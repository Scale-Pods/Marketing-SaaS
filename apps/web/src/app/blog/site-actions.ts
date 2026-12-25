"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, appBaseUrl, blogPageAddress, blogPublishSchema, connectCustomSchema, guessWebflowMapping, webflowId, webflowMappingProblem, webflowMappingSchema, webflowOwnFields, webflowSettingsSchema, type LiveKit, type SiteKind } from "@growth-os/shared";
import { buildLivePost, livePostUrl, newLiveKey } from "@growth-os/shared/src/blog-live";
import { WEBFLOW_API, webflowClient } from "@growth-os/shared/src/webflow";
import { authorizeUrl, findWordPress, wordPressClient } from "@growth-os/shared/src/wordpress";
import type { BlogPost, Json } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { audit } from "@/lib/api/audit";
import { createJob } from "@/lib/api/jobs";
import { blogAssetIds, loadBlogBrand, toBlogContent } from "@/lib/server-only/blog";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

const uuid = z.string().uuid();
const address = z.string().trim().min(1, "Type the website's address.").max(500);
const connectInput = z
  .object({
    brandId: uuid,
    address,
    // A colon would end the name early in the login header.
    login: z.string().trim().min(1, "Type your WordPress username.").max(200).regex(/^[^:]+$/, "That username cannot be used here."),
    password: z.string().trim().min(1, "Paste the application password.").max(200),
  })
  .strict();

/** Connecting a website gives this app a login to it, so it is for owners and admins, like the social channels. */
function assertManager(ctx: OrgContext) {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only owners and admins can connect or disconnect websites.", 403);
}

async function assertBrand(ctx: OrgContext, brandId: string) {
  const { data } = await ctx.supabase.from("brands").select("id").eq("id", brandId).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That brand was not found.", 404);
}

async function saveSite(
  ctx: OrgContext,
  brandId: string,
  kind: SiteKind,
  site: { url: string; name: string; apiUrl: string; adminUrl: string },
  account: { accountName: string; login: string; secret: string },
  settings: Json = {},
) {
  const { data: siteId, error } = await createAdminClient().rpc("blog_site_save", {
    p_org: ctx.orgId,
    p_brand: brandId,
    p_user: ctx.user.id,
    p_kind: kind,
    p_url: site.url,
    p_name: site.name,
    p_api_url: site.apiUrl,
    p_admin_url: site.adminUrl,
    p_account_name: account.accountName,
    p_login: account.login,
    p_secret: account.secret,
    p_settings: settings,
  });
  if (error || !siteId) {
    ctx.log.error("could not save website", { error: error?.message });
    throw new AppError("INTERNAL_ERROR", "The website could not be saved. Please try again.", 500);
  }
  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, "blog_site.connected", { type: "blog_site", id: siteId }, { kind, website: site.url });
  revalidatePath("/settings/channels");
}

// ---- WordPress ----
/** Step one: is there a WordPress at this address, and where does its owner make a password for us? */
export const findSiteAction = withOrgAction({ feature: "blog", level: "full", input: z.object({ address }).strict() }, async (ctx, i) => {
  assertManager(ctx);
  const site = await findWordPress(i.address);
  return { name: site.name, url: site.url, authorizeUrl: authorizeUrl(site) };
});

/** Step two: sign in with that password and keep it, encrypted. The website is looked up again: nothing comes from the browser. */
export const connectSiteAction = withOrgAction(
  { feature: "blog", level: "full", input: connectInput },
  async (ctx, i) => {
    assertManager(ctx);
    await assertBrand(ctx, i.brandId);
    const site = await findWordPress(i.address);
    const me = await wordPressClient({ apiUrl: site.apiUrl, login: i.login, secret: i.password }).whoAmI();
    await saveSite(ctx, i.brandId, "wordpress", site, { accountName: me.name, login: i.login, secret: i.password });
    return { name: site.name };
  },
);

// ---- Webflow ----
const key = z.string().trim().min(1).max(300);
const webflowFieldsInput = z.object({ key, collectionId: webflowId }).strict();
const connectWebflowInput = z.object({ brandId: uuid, key, collectionId: webflowId, fields: webflowMappingSchema }).strict();
const BLOG_LIKE = /blog|post|article|news|insight/i;

function openWebflow(token: string) {
  if (!/^[A-Za-z0-9._-]{20,}$/.test(token)) throw new AppError("VALIDATION_ERROR", "That does not look like a token from Webflow. Copy the whole token and paste it again.", 400);
  return webflowClient(token);
}

/** Step one: which site does this key open, and which of its lists could hold blog posts? */
export const webflowSiteAction = withOrgAction({ feature: "blog", level: "full", input: z.object({ key }).strict() }, async (ctx, i) => {
  assertManager(ctx);
  const webflow = openWebflow(i.key);
  const site = await webflow.site();
  const collections = await webflow.collections(site.id);
  if (collections.length === 0) throw new AppError("VALIDATION_ERROR", "This Webflow site has no CMS collection yet. Add one for blog posts in Webflow first.", 400);
  return { name: site.name, url: site.url, collections: collections.map((c) => ({ id: c.id, name: c.name })), suggested: collections.find((c) => BLOG_LIKE.test(c.name) || BLOG_LIKE.test(c.slug))?.id ?? null };
});

/** Step two: the fields of that list, with a proposal for what goes where. */
export const webflowFieldsAction = withOrgAction({ feature: "blog", level: "full", input: webflowFieldsInput }, async (ctx, i) => {
  assertManager(ctx);
  const fields = webflowOwnFields(await openWebflow(i.key).fields(i.collectionId)).map(({ slug, name, type, required }) => ({ slug, name, type, required }));
  return { fields, mapping: guessWebflowMapping(fields) };
});

/** Step three: everything is looked up and checked again here, then kept. */
export const connectWebflowAction = withOrgAction({ feature: "blog", level: "full", input: connectWebflowInput }, async (ctx, i) => {
  assertManager(ctx);
  await assertBrand(ctx, i.brandId);
  const webflow = openWebflow(i.key);
  const site = await webflow.site();
  const collection = (await webflow.collections(site.id)).find((c) => c.id === i.collectionId);
  if (!collection) throw new AppError("NOT_FOUND", "That collection is not in this Webflow site.", 404);
  const problem = webflowMappingProblem(await webflow.fields(collection.id), i.fields);
  if (problem) throw new AppError("VALIDATION_ERROR", problem, 400);
  const settings = webflowSettingsSchema.parse({ siteId: site.id, collectionId: collection.id, collectionSlug: collection.slug, collectionName: collection.name.slice(0, 200), fields: i.fields });
  await saveSite(ctx, i.brandId, "webflow", { ...site, apiUrl: WEBFLOW_API }, { accountName: collection.name.slice(0, 200), login: "", secret: i.key }, settings as Json);
  return { name: site.name };
});

// ---- A website the customer built ----
/** The key is made here and shown once. Only its fingerprint is kept. Connecting again makes a new one. */
export const connectCustomAction = withOrgAction({ feature: "blog", level: "full", input: connectCustomSchema }, async (ctx, i) => {
  assertManager(ctx);
  await assertBrand(ctx, i.brandId);
  const url = blogPageAddress(i.address);
  if (!url) throw new AppError("VALIDATION_ERROR", "That does not look like a web address. Type it like example.com/blog.", 400);
  const { key, hash } = newLiveKey();
  const name = new URL(url).host.replace(/^www\./, "");
  const { data: siteId, error } = await createAdminClient().rpc("blog_site_connect_custom", {
    p_org: ctx.orgId,
    p_brand: i.brandId,
    p_user: ctx.user.id,
    p_url: url,
    p_name: name,
    p_key_hash: hash,
    p_kit: i.kit,
  });
  if (error || !siteId) {
    ctx.log.error("could not save website", { error: error?.message });
    throw new AppError("INTERNAL_ERROR", "The website could not be saved. Please try again.", 500);
  }
  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, "blog_site.connected", { type: "blog_site", id: siteId }, { kind: "custom", website: url });
  revalidatePath("/settings/channels");
  return { key, name };
});

/** Put an approved post on a website that reads its posts from us, or update it there. The database checks it again. */
export const showOnWebsiteAction = withOrgAction({ feature: "blog", level: "edit", input: blogPublishSchema.pick({ postId: true, siteId: true, version: true }) }, async (ctx, i) => {
  const [{ data: row }, { data: site }] = await Promise.all([
    ctx.supabase.from("blog_posts").select("*").eq("id", i.postId).eq("org_id", ctx.orgId).maybeSingle(),
    ctx.supabase.from("blog_sites").select("id, brand_id, kind, url, status, settings").eq("id", i.siteId).eq("org_id", ctx.orgId).maybeSingle(),
  ]);
  const post = row as BlogPost | null;
  if (!post) throw new AppError("NOT_FOUND", "That post was not found.", 404);
  if (!site || site.kind !== "custom" || site.brand_id !== post.brand_id || site.status !== "active") throw new AppError("NOT_FOUND", "That website is not connected to this brand.", 404);
  if (post.status !== "approved") throw new AppError("FORBIDDEN", "This post has to be approved before it can be published.", 403);
  if (post.version !== i.version) throw new AppError("VALIDATION_ERROR", "This post was changed after you opened it. Reload the page first.", 409);

  const content = toBlogContent(post);
  const ids = [...new Set(blogAssetIds(content).filter((x): x is string => x !== null))];
  const [brandRes, assetsRes] = await Promise.all([
    ctx.supabase.from("brands").select("id, name").eq("org_id", ctx.orgId).eq("id", post.brand_id).single(),
    ids.length
      ? ctx.supabase.from("media_assets").select("id, content_type").eq("org_id", ctx.orgId).in("id", ids)
      : Promise.resolve({ data: [] as { id: string; content_type: string }[], error: null }),
  ]);
  if (brandRes.error || assetsRes.error) throw new AppError("INTERNAL_ERROR", "The post could not be loaded. Please try again.", 500);

  const base = appBaseUrl(process.env.NEXT_PUBLIC_APP_URL);
  const { data, pictures } = buildLivePost({
    content,
    slug: post.slug,
    date: post.decided_at ?? post.updated_at,
    brand: await loadBlogBrand(ctx.supabase, ctx.orgId, brandRes.data),
    imageTypes: Object.fromEntries((assetsRes.data ?? []).map((a) => [a.id, a.content_type])),
    pictureUrl: (id) => `${base}/media/blog/${site.id}/${id}`,
  });
  const url = livePostUrl(site.url, (site.settings as { kit: LiveKit }).kit, post.slug);
  const { error } = await createAdminClient().rpc("blog_live_publish", {
    p_org: ctx.orgId,
    p_user: ctx.user.id,
    p_post: post.id,
    p_site: site.id,
    p_version: i.version,
    p_url: url,
    p_data: data as unknown as Json,
    p_pictures: pictures,
  });
  if (error) {
    // The database's own refusals are written for the person.
    if (error.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 409);
    ctx.log.error("could not put the post on the website", { blog_post_id: post.id, error: error.message });
    throw new AppError("INTERNAL_ERROR", "The post could not be published. Please try again.", 500);
  }
  revalidatePath(`/blog/${post.id}`);
  return { url };
});

export const takeOffWebsiteAction = withOrgAction({ feature: "blog", level: "edit", input: blogPublishSchema.pick({ postId: true, siteId: true }) }, async (ctx, i) => {
  const { data: done, error } = await createAdminClient().rpc("blog_live_remove", { p_org: ctx.orgId, p_user: ctx.user.id, p_post: i.postId, p_site: i.siteId });
  if (error) {
    ctx.log.error("could not take the post off the website", { blog_post_id: i.postId, error: error.message });
    throw new AppError("INTERNAL_ERROR", "The post could not be taken off the website. Please try again.", 500);
  }
  if (!done) throw new AppError("NOT_FOUND", "That post is not on this website.", 404);
  revalidatePath(`/blog/${i.postId}`);
  return {};
});

export const disconnectSiteAction = withOrgAction({ feature: "blog", level: "full", input: z.object({ siteId: uuid }).strict() }, async (ctx, i) => {
  assertManager(ctx);
  const { data: site } = await ctx.supabase.from("blog_sites").select("id, kind, url, api_url").eq("id", i.siteId).eq("org_id", ctx.orgId).maybeSingle();
  if (!site) throw new AppError("NOT_FOUND", "That website was not found in this workspace.", 404);
  const admin = createAdminClient();

  // Best effort: the website may be down or the password already gone. Our own copy is deleted either way.
  // A Webflow key can only be deleted in Webflow itself.
  let revoked = false;
  const { data: login } = site.kind === "wordpress" ? await admin.rpc("blog_site_login", { p_site: site.id }) : { data: null };
  if (login?.[0]) {
    try {
      await wordPressClient({ apiUrl: site.api_url, ...login[0] }).forgetUs();
      revoked = true;
    } catch (e) {
      ctx.log.warn("could not take the password back on the website", { site_id: site.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const { data: done, error } = await admin.rpc("blog_site_disconnect", { p_site: site.id, p_org: ctx.orgId });
  if (error || !done) {
    ctx.log.error("could not disconnect website", { site_id: site.id, error: error?.message });
    throw new AppError("INTERNAL_ERROR", "The website could not be disconnected. Please try again.", 500);
  }
  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, "blog_site.disconnected", { type: "blog_site", id: site.id }, { website: site.url });
  revalidatePath("/settings/channels");
  return { revoked };
});

/** Send an approved post to a connected website. The database checks the approval and the version again when it leaves. */
export const publishBlogAction = withOrgAction({ feature: "blog", level: "edit", input: blogPublishSchema }, async (ctx, i) => {
  const [{ data: post }, { data: site }] = await Promise.all([
    ctx.supabase.from("blog_posts").select("id, brand_id, status, version").eq("id", i.postId).eq("org_id", ctx.orgId).maybeSingle(),
    ctx.supabase.from("blog_sites").select("id, brand_id, status, kind").eq("id", i.siteId).eq("org_id", ctx.orgId).maybeSingle(),
  ]);
  if (!post) throw new AppError("NOT_FOUND", "That post was not found.", 404);
  if (!site || site.brand_id !== post.brand_id) throw new AppError("NOT_FOUND", "That website is not connected to this brand.", 404);
  if (post.status !== "approved") throw new AppError("FORBIDDEN", "This post has to be approved before it can be published.", 403);
  if (post.version !== i.version) throw new AppError("VALIDATION_ERROR", "This post was changed after you opened it. Reload the page first.", 409);
  if (site.status !== "active") throw new AppError("VALIDATION_ERROR", "That website has to be connected again first.", 400);
  if (site.kind === "custom") throw new AppError("VALIDATION_ERROR", "This website reads its posts itself. Reload the page and try again.", 400);
  const job = await createJob(ctx, { kind: "blog.publish", brandId: post.brand_id, input: i });
  revalidatePath(`/blog/${post.id}`);
  return job;
});
