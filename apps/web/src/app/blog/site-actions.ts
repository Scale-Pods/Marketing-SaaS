"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, blogPublishSchema } from "@growth-os/shared";
import { authorizeUrl, findWordPress, wordPressClient } from "@growth-os/shared/src/wordpress";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { audit } from "@/lib/api/audit";
import { createJob } from "@/lib/api/jobs";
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
    const { data: siteId, error } = await createAdminClient().rpc("blog_site_save", {
      p_org: ctx.orgId,
      p_brand: i.brandId,
      p_user: ctx.user.id,
      p_kind: "wordpress",
      p_url: site.url,
      p_name: site.name,
      p_api_url: site.apiUrl,
      p_admin_url: site.adminUrl,
      p_account_name: me.name,
      p_login: i.login,
      p_secret: i.password,
    });
    if (error || !siteId) {
      ctx.log.error("could not save website", { error: error?.message });
      throw new AppError("INTERNAL_ERROR", "The website could not be saved. Please try again.", 500);
    }
    await audit({ userId: ctx.user.id, orgId: ctx.orgId }, "blog_site.connected", { type: "blog_site", id: siteId }, { kind: "wordpress", website: site.url });
    revalidatePath("/settings/channels");
    return { name: site.name };
  },
);

export const disconnectSiteAction = withOrgAction({ feature: "blog", level: "full", input: z.object({ siteId: uuid }).strict() }, async (ctx, i) => {
  assertManager(ctx);
  const { data: site } = await ctx.supabase.from("blog_sites").select("id, url, api_url").eq("id", i.siteId).eq("org_id", ctx.orgId).maybeSingle();
  if (!site) throw new AppError("NOT_FOUND", "That website was not found in this workspace.", 404);
  const admin = createAdminClient();

  // Best effort: the website may be down or the password already gone. Our own copy is deleted either way.
  let revoked = false;
  const { data: login } = await admin.rpc("blog_site_login", { p_site: site.id });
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
    ctx.supabase.from("blog_sites").select("id, brand_id, status").eq("id", i.siteId).eq("org_id", ctx.orgId).maybeSingle(),
  ]);
  if (!post) throw new AppError("NOT_FOUND", "That post was not found.", 404);
  if (!site || site.brand_id !== post.brand_id) throw new AppError("NOT_FOUND", "That website is not connected to this brand.", 404);
  if (post.status !== "approved") throw new AppError("FORBIDDEN", "This post has to be approved before it can be published.", 403);
  if (post.version !== i.version) throw new AppError("VALIDATION_ERROR", "This post was changed after you opened it. Reload the page first.", 409);
  if (site.status !== "active") throw new AppError("VALIDATION_ERROR", "That website has to be connected again first.", 400);
  const job = await createJob(ctx, { kind: "blog.publish", brandId: post.brand_id, input: i });
  revalidatePath(`/blog/${post.id}`);
  return job;
});
