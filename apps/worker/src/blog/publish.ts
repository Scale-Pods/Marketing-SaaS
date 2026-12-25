import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { AppError, blogBodySchema, blogCtaSchema, blogFaqsSchema, blogPublishSchema, webflowSettingsSchema, EMPTY_CTA, type BlogContent, type SiteKind } from "@growth-os/shared";
import { webflowWriter } from "@growth-os/shared/src/webflow";
import { WebsiteError, type PictureId, type SitePicture, type SitePost, type SiteWriter } from "@growth-os/shared/src/website";
import { wordPressWriter } from "@growth-os/shared/src/wordpress";
import { RetryableJobError, type Handler, type Logger } from "../runner";
import type { ObjectStore } from "../r2";

export interface ClaimedPublication {
  id: string;
  orgId: string;
  siteId: string;
  slug: string;
  content: BlogContent;
  /** ISO time this post was first sent there. */
  date: string;
  site: ConnectedSite;
  /** The post's id on the website, when it is already there. */
  remoteId: string | null;
  /** Upload id -> the id of that picture in the website's library. */
  media: Record<string, PictureId>;
}
export interface ConnectedSite {
  kind: SiteKind;
  url: string;
  apiUrl: string;
  settings: unknown;
}
interface PictureFile {
  type: string;
  bytes: Buffer;
}

export interface BlogPublishStore {
  /** Takes the post for this job after the database checked approval, version, brand and website. Throws an AppError that says why not. */
  claim(jobId: string, version: number): Promise<ClaimedPublication>;
  login(siteId: string): Promise<{ login: string; secret: string } | null>;
  /** Null when the picture is not in this workspace. */
  picture(orgId: string, assetId: string): Promise<PictureFile | null>;
  /** Written right after the website confirmed each step, so a retry goes on from there. */
  remember(jobId: string, publicationId: string, patch: { remoteId?: string | null; media?: Record<string, PictureId> }): Promise<void>;
  complete(jobId: string, publicationId: string, r: { url: string | null; live: boolean; version: number }): Promise<void>;
  needsReconnect(siteId: string): Promise<void>;
}

const NAMES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

interface BlogPublishDeps {
  store: BlogPublishStore;
  log: Logger;
  writer?: (site: ConnectedSite, login: { login: string; secret: string }) => SiteWriter;
}

export function writerFor(site: ConnectedSite, login: { login: string; secret: string }): SiteWriter {
  if (site.kind === "wordpress") return wordPressWriter({ apiUrl: site.apiUrl, ...login });
  const settings = webflowSettingsSchema.safeParse(site.settings);
  if (!settings.success) throw new AppError("VALIDATION_ERROR", "The settings of that website could not be read. Connect it again in Channels.", 400);
  return webflowWriter(login.secret, site.url, settings.data);
}

/** Some websites limit how large a picture may be. A JPEG of the same picture is much smaller; the original stays as it is. */
async function fit(file: PictureFile, limit: number | undefined): Promise<PictureFile> {
  if (!limit || file.bytes.length <= limit) return file;
  for (const quality of [88, 75, 60]) {
    const bytes = await sharp(file.bytes).rotate().flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (bytes.length <= limit) return { type: "image/jpeg", bytes };
  }
  throw new AppError("VALIDATION_ERROR", "One of the pictures is too large for that website. Use a smaller one.", 400);
}

/**
 * blog.publish: sends an approved post to a connected website. Free: no AI is involved.
 * Order matters: pictures, then an empty hidden draft whose id is stored, then the text, and only then "published" here.
 */
export function blogPublishHandler(d: BlogPublishDeps): Handler {
  return async ({ job, heartbeat }) => {
    const input = blogPublishSchema.safeParse(job.input_ref);
    if (!input.success) throw new AppError("VALIDATION_ERROR", "This request could not be read. Publish the post again.", 400);
    const { live, version } = input.data;
    const pub = await d.store.claim(job.id, version);
    const ids = { org_id: job.org_id, job_id: job.id, publication_id: pub.id, site_id: pub.siteId };
    const login = await d.store.login(pub.siteId);
    if (!login) throw new AppError("PROVIDER_ERROR", "That website has to be connected again first. An owner or admin can do it in Channels.", 502);
    const website = (d.writer ?? writerFor)(pub.site, login);

    try {
      const { content } = pub;
      await heartbeat({ percent: 10, label: "Sending the pictures" });
      const used = [...new Set([content.coverAssetId, ...content.body.map((b) => (b.type === "image" ? b.assetId : null))])].filter((x): x is string => x !== null);
      const there = await website.picturesStillThere(used.flatMap((a) => (pub.media[a] ? [pub.media[a]!] : [])));
      const media = { ...pub.media };
      const pictures = new Map<string, SitePicture>();
      let n = 0;
      for (const assetId of used) {
        n++;
        const known = media[assetId];
        const url = known ? there.get(known) : undefined;
        if (known && url) {
          pictures.set(assetId, { id: known, url });
          continue;
        }
        const stored = await d.store.picture(job.org_id, assetId);
        // A post with a hole in it is worse than no post.
        if (!stored || !NAMES[stored.type]) throw new AppError("NOT_FOUND", "One of the pictures could not be read, so nothing was published. Open the post and check its pictures.", 404);
        const file = await fit(stored, website.maxPictureBytes);
        const inText = content.body.find((b) => b.type === "image" && b.assetId === assetId);
        const alt = assetId === content.coverAssetId ? content.coverAlt : inText?.type === "image" ? inText.alt : "";
        const sent = await website.addPicture({ name: `${pub.slug.slice(0, 60)}-${n}.${NAMES[file.type]}`, type: file.type, bytes: file.bytes, alt });
        media[assetId] = sent.id;
        pictures.set(assetId, sent);
        await d.store.remember(job.id, pub.id, { media });
        await heartbeat({ percent: 10 + Math.round((60 * n) / used.length), label: "Sending the pictures" });
      }

      await heartbeat({ percent: 75, label: "Writing the post" });
      const post: SitePost = { content, slug: pub.slug, date: pub.date, picture: (a) => pictures.get(a) ?? null };
      const start = async () => {
        const id = await website.start(`growth-os-${pub.id}`, post);
        await d.store.remember(job.id, pub.id, { remoteId: id });
        return id;
      };
      let result: { url: string | null; live: boolean };
      try {
        result = await website.write(pub.remoteId ?? (await start()), post, live);
      } catch (e) {
        // Someone deleted it on the website: put it there again.
        if (!pub.remoteId || !(e instanceof WebsiteError) || e.problem !== "gone") throw e;
        d.log.info("post was deleted on the website, adding it again", ids);
        result = await website.write(await start(), post, live);
      }
      await d.store.complete(job.id, pub.id, { ...result, version });
      d.log.info("blog post published", { ...ids, live: result.live });
      return { output: { publicationId: pub.id, url: result.url, live: result.live } };
    } catch (e) {
      if (!(e instanceof WebsiteError)) throw e;
      d.log.warn("website refused the blog post", { ...ids, problem: e.problem, detail: e.details });
      if (e.problem === "login") {
        await d.store.needsReconnect(pub.siteId);
        throw new AppError("PROVIDER_ERROR", "The website no longer accepts our login. An owner or admin has to connect it again in Channels.", 502);
      }
      if (e.problem === "down") throw new RetryableJobError(e.message, `${e.message} We tried several times. Try again later.`);
      throw e;
    }
  };
}

export function supabaseBlogPublishStore(db: SupabaseClient, objects: ObjectStore): BlogPublishStore {
  const must = (error: { message: string } | null, what: string) => {
    if (error) throw new Error(`${what}: ${error.message}`);
  };
  return {
    async claim(jobId, version) {
      const claimed = await db.rpc("claim_blog_publication", { p_job: jobId });
      // The database words its own refusals for the customer.
      if (claimed.error?.code === "P0001") throw new AppError("VALIDATION_ERROR", claimed.error.message, 400);
      must(claimed.error, "claim blog publication");
      const { publication_id, post_id, site_id } = (claimed.data as { publication_id: string; post_id: string; site_id: string }[])[0]!;
      const [pub, post, site] = await Promise.all([
        db.from("blog_publications").select("org_id, remote_id, media, created_at").eq("id", publication_id).single(),
        db.from("blog_posts").select("*").eq("id", post_id).single(),
        db.from("blog_sites").select("kind, url, api_url, settings").eq("id", site_id).single(),
      ]);
      must(pub.error ?? post.error ?? site.error, "load blog publication");
      const row = post.data as Record<string, unknown> & { title: string; slug: string };
      // The text is read after the check above. An edit in between must not go out unapproved.
      if (row.status !== "approved" || row.version !== version) {
        throw new AppError("VALIDATION_ERROR", "This post was changed after it was approved, so it was not published. Get it approved again first.", 400);
      }
      const body = blogBodySchema.safeParse(row.body);
      if (!body.success) throw new AppError("INTERNAL_ERROR", "This post could not be read, so nothing was published.", 500);
      const faqs = blogFaqsSchema.safeParse(row.faqs);
      const cta = blogCtaSchema.safeParse(row.cta);
      const text = (k: string) => (typeof row[k] === "string" ? (row[k] as string) : "");
      return {
        id: publication_id,
        orgId: pub.data!.org_id as string,
        siteId: site_id,
        slug: row.slug,
        date: new Date(pub.data!.created_at as string).toISOString(),
        site: { kind: site.data!.kind as SiteKind, url: site.data!.url as string, apiUrl: site.data!.api_url as string, settings: site.data!.settings },
        remoteId: (pub.data!.remote_id as string | null) ?? null,
        media: (pub.data!.media ?? {}) as Record<string, PictureId>,
        content: {
          title: row.title,
          category: text("category"),
          author: text("author_name"),
          excerpt: text("excerpt"),
          metaTitle: text("meta_title"),
          metaDescription: text("meta_description"),
          coverAssetId: (row.cover_asset_id as string | null) ?? null,
          coverAlt: text("cover_alt"),
          body: body.data,
          faqs: faqs.success ? faqs.data : [],
          cta: cta.success ? cta.data : EMPTY_CTA,
          template: row.template as BlogContent["template"],
          theme: row.theme as BlogContent["theme"],
        },
      };
    },
    async login(siteId) {
      const { data, error } = await db.rpc("blog_site_login", { p_site: siteId });
      must(error, "load website login");
      return (data as { login: string; secret: string }[] | null)?.[0] ?? null;
    },
    async picture(orgId, assetId) {
      const { data, error } = await db.from("media_assets").select("path, content_type").eq("id", assetId).eq("org_id", orgId).maybeSingle();
      must(error, "load picture");
      return data ? { type: data.content_type as string, bytes: await objects.get(data.path as string) } : null;
    },
    async remember(jobId, publicationId, patch) {
      const row = { ...(patch.remoteId !== undefined ? { remote_id: patch.remoteId } : {}), ...(patch.media ? { media: patch.media } : {}) };
      const { data, error } = await db.from("blog_publications").update(row).eq("id", publicationId).eq("sending_job", jobId).select("id");
      must(error, "remember blog publication");
      if (!data?.length) throw new Error("this job no longer holds that publication");
    },
    async complete(jobId, publicationId, r) {
      const { error } = await db.rpc("complete_blog_publication", { p_job: jobId, p_publication: publicationId, p_url: r.url, p_status: r.live ? "live" : "draft", p_version: r.version });
      must(error, "complete blog publication");
    },
    async needsReconnect(siteId) {
      const { error } = await db.from("blog_sites").update({ status: "needs_reconnect" }).eq("id", siteId).eq("status", "active");
      must(error, "mark website");
    },
  };
}
