import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { UnreachableError, safeRequest, type SafeFetch, type SafeRequest, type SafeResponse } from "./net-guard";
import { WebsiteError, httpsUrl, readJson, type SitePost, type SiteWriter } from "./website";
import { blogToWebflow } from "./blog-html-webflow";
import { webflowId, type WebflowField, type WebflowSettings } from "./webflow-fields";

/**
 * Webflow's Data API (v2), signed in with a site token: a key the customer makes for one site and can delete at any time.
 * Server code only; import as "@growth-os/shared/src/webflow".
 */
export const WEBFLOW_API = "https://api.webflow.com/v2/";
/** Webflow's own limit for pictures. */
const MAX_PICTURE = 4 * 1024 * 1024;

const list = <T extends z.ZodTypeAny>(item: T) => z.array(item);
const siteShape = z.object({
  id: webflowId,
  displayName: z.string().default(""),
  shortName: z.string().regex(/^[a-z0-9-]{1,100}$/i),
  customDomains: list(z.object({ url: z.string() })).nullish(),
});
const collectionShape = z.object({ id: webflowId, displayName: z.string(), slug: z.string().default("") });
const fieldShape = z.object({
  slug: z.string().default(""),
  displayName: z.string(),
  type: z.string(),
  isRequired: z.boolean().default(false),
  isEditable: z.boolean().nullish(),
  validations: z.object({ options: list(z.object({ id: z.string(), name: z.string() })).nullish(), collectionId: z.string().nullish() }).passthrough().nullish().catch(null),
});
const itemShape = z.object({ id: webflowId, lastPublished: z.string().nullish(), isArchived: z.boolean().nullish(), fieldData: z.object({ name: z.string().nullish(), slug: z.string().nullish() }).passthrough() });
const itemsShape = z.object({ items: list(itemShape) });

function problemOf(res: SafeResponse): WebsiteError {
  const answer = readJson(res.body) as { code?: unknown; message?: unknown; details?: unknown } | null;
  const code = typeof answer?.code === "string" ? answer.code.slice(0, 80) : "";
  const detail = `status ${res.status}${code ? ` ${code}` : ""}`;
  if (res.status === 429) return new WebsiteError("down", "Webflow asked us to slow down.", detail);
  if (res.status >= 500 || res.status === 408) return new WebsiteError("down", "Webflow did not answer properly.", detail);
  if (res.status === 401) return new WebsiteError("login", "Webflow did not accept the token. Copy it again, or make a new one.", detail);
  if (res.status === 403) return new WebsiteError("refused", "This token may not do that. Make a new one with CMS and Assets on “Read and write” and Sites on “Read-only”.", detail);
  if (res.status === 404) return new WebsiteError("gone", "That is no longer in Webflow.", detail);
  if (res.status === 409) return new WebsiteError("refused", "Webflow could not make the post public. Publish the whole site once in Webflow, to all its domains, then try again.", detail);

  // Which field it was about: from Webflow's own field names, so shown only when it looks like one.
  const about = (Array.isArray(answer?.details) ? answer.details : [])
    .map((d) => (d && typeof d === "object" ? (d as { param?: unknown; description?: unknown }) : {}))
    .find((d) => typeof d.param === "string");
  const field = typeof about?.param === "string" ? about.param.replace(/^fieldData\./, "") : "";
  if (field === "slug") return new WebsiteError("refused", "Another post in Webflow already has this web address. Change the web address of this post, or delete the other one in Webflow.", `${detail} slug`);
  if (/^[A-Za-z0-9_-]{1,120}$/.test(field)) return new WebsiteError("refused", `Webflow did not accept what goes into the field “${field}”. If its rules changed, connect the site again in Channels.`, `${detail} ${field}`);
  return new WebsiteError("refused", "Webflow did not accept the post.", detail);
}

/** A file in the form that storage services take: the fields they signed, then the file. */
export function multipart(fields: Record<string, string>, file: { name: string; type: string; bytes: Buffer }): { type: string; body: Buffer } {
  const boundary = `growthos-${randomUUID()}`;
  const safe = (s: string) => s.replace(/[\r\n"]/g, "");
  const head = Object.entries(fields)
    .map(([k, v]) => `--${boundary}\r\ncontent-disposition: form-data; name="${safe(k)}"\r\n\r\n${v}\r\n`)
    .join("");
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([
      Buffer.from(`${head}--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="${safe(file.name)}"\r\ncontent-type: ${safe(file.type)}\r\n\r\n`),
      file.bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

export interface WebflowSite {
  id: string;
  name: string;
  url: string;
  adminUrl: string;
}
interface FullField extends WebflowField {
  options: { id: string; name: string }[];
  collectionId: string | null;
}

export function webflowClient(token: string, fetch: SafeFetch = safeRequest) {
  async function call<T>(shape: z.ZodType<T, z.ZodTypeDef, unknown>, path: string, init: SafeRequest & { query?: Record<string, string>; json?: object } = {}): Promise<T> {
    const { query, json, headers, ...rest } = init;
    const url = new URL(path, WEBFLOW_API);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    let res: SafeResponse;
    try {
      res = await fetch(url.href, {
        timeoutMs: 30_000,
        maxBytes: 5_000_000,
        ...rest,
        headers: { accept: "application/json", authorization: `Bearer ${token.trim()}`, ...(json ? { "content-type": "application/json" } : {}), ...headers },
        ...(json ? { body: JSON.stringify(json) } : {}),
      });
    } catch (e) {
      if (e instanceof UnreachableError) throw new WebsiteError("down", "Webflow could not be reached.", e.message);
      throw e;
    }
    if (res.status < 200 || res.status >= 300) throw problemOf(res);
    const parsed = shape.safeParse(readJson(res.body));
    if (!parsed.success) throw new WebsiteError("down", "Webflow sent an answer we could not read.", `status ${res.status}`);
    return parsed.data;
  }

  return {
    call,

    /** The site this key belongs to. */
    async site(): Promise<WebflowSite> {
      const { sites } = await call(z.object({ sites: list(siteShape) }), "sites");
      const s = sites[0];
      if (!s) throw new WebsiteError("refused", "This token does not open any site.");
      // A key made for a whole account would let us in everywhere. We only want one site.
      if (sites.length > 1) throw new WebsiteError("refused", "This token opens several sites. Make one in the settings of the site itself, under Apps & integrations.");
      const domain = s.customDomains?.map((d) => httpsUrl(`https://${d.url.replace(/^https?:\/\//, "")}`)).find((u) => u !== null);
      return { id: s.id, name: (s.displayName || s.shortName).slice(0, 200), url: (domain ?? `https://${s.shortName}.webflow.io`).replace(/\/+$/, ""), adminUrl: `https://webflow.com/design/${s.shortName}` };
    },

    async collections(siteId: string): Promise<{ id: string; name: string; slug: string }[]> {
      const { collections } = await call(z.object({ collections: list(collectionShape) }), `sites/${siteId}/collections`);
      return collections.map((c) => ({ id: c.id, name: c.displayName, slug: c.slug }));
    },

    async fields(collectionId: string): Promise<FullField[]> {
      const { fields } = await call(z.object({ fields: list(fieldShape) }), `collections/${collectionId}`);
      return fields
        .filter((f) => f.slug && f.isEditable !== false)
        .map((f) => ({ slug: f.slug, name: f.displayName, type: f.type, required: f.isRequired, options: f.validations?.options ?? [], collectionId: f.validations?.collectionId ?? null }));
    },
  };
}

export function webflowWriter(token: string, siteUrl: string, settings: WebflowSettings, fetch: SafeFetch = safeRequest): SiteWriter {
  const client = webflowClient(token, fetch);
  const items = `collections/${settings.collectionId}/items`;
  // One bad picture must stop the post, not be left out of it without a word.
  const strict = { skipInvalidFiles: "false" };
  let known: Promise<FullField[]> | null = null;

  const named = async (collectionId: string, name: string): Promise<string | null> => {
    // Webflow compares names to the letter. People do not, so its first hundred are looked through as well.
    const tries: Record<string, string>[] = [{ name, limit: "10" }, { limit: "100" }];
    for (const query of tries) {
      const { items: found } = await client.call(itemsShape, `collections/${collectionId}/items`, { query });
      const match = found.find((i) => !i.isArchived && i.fieldData.name?.trim().toLowerCase() === name.toLowerCase());
      if (match) return match.id;
    }
    return null;
  };

  /** A name in the form its field wants. Undefined when the website does not have it: the post goes out without. */
  async function valueFor(field: FullField, name: string): Promise<string | string[] | undefined> {
    if (field.type === "PlainText") return name;
    if (field.type === "Option") return field.options.find((o) => o.name.trim().toLowerCase() === name.toLowerCase())?.id;
    const ref = name && field.collectionId && webflowId.safeParse(field.collectionId).success ? await named(field.collectionId, name) : null;
    return ref ? (field.type === "MultiReference" ? [ref] : ref) : undefined;
  }

  async function fieldData({ content: c, slug, date, picture }: SitePost): Promise<Record<string, unknown>> {
    const fields = await (known ??= client.fields(settings.collectionId));
    const cover = c.coverAssetId ? picture(c.coverAssetId) : null;
    const image = cover ? { fileId: cover.id, url: cover.url, alt: c.coverAlt.trim() } : null;
    const values: Record<keyof WebflowSettings["fields"], (f: FullField) => unknown> = {
      body: () => blogToWebflow(c, picture),
      summary: () => c.excerpt.trim(),
      cover: () => image,
      thumbnail: () => image,
      date: () => date,
      author: (f) => valueFor(f, c.author.trim()),
      category: (f) => valueFor(f, c.category.trim()),
      searchTitle: () => c.metaTitle.trim() || c.title,
      searchText: () => c.metaDescription.trim() || c.excerpt.trim(),
    };
    const out: Record<string, unknown> = { name: c.title, slug };
    for (const [part, fieldSlug] of Object.entries(settings.fields) as [keyof typeof values, string | undefined][]) {
      // A field deleted in Webflow since it was chosen is left out, except the one that carries the text.
      const field = fields.find((f) => f.slug === fieldSlug);
      if (!field) {
        if (part === "body") throw new WebsiteError("refused", "The field for the text is no longer in Webflow. Connect the site again in Channels and choose another one.");
        continue;
      }
      const value = await values[part](field);
      if (value !== undefined) out[field.slug] = value;
    }
    return out;
  }

  return {
    maxPictureBytes: MAX_PICTURE,

    async picturesStillThere(ids) {
      const found = new Map<string | number, string>();
      for (const id of ids) {
        if (!webflowId.safeParse(id).success) continue;
        try {
          const a = await client.call(z.object({ hostedUrl: z.string() }), `assets/${id}`);
          const url = httpsUrl(a.hostedUrl);
          if (url) found.set(id, url);
        } catch (e) {
          if (!(e instanceof WebsiteError) || e.problem !== "gone") throw e;
        }
      }
      return found;
    },

    async addPicture(file) {
      const slot = await client.call(z.object({ id: webflowId, uploadUrl: z.string(), hostedUrl: z.string(), uploadDetails: z.record(z.string()) }), `sites/${settings.siteId}/assets`, {
        method: "POST",
        json: { fileName: file.name, fileHash: createHash("md5").update(file.bytes).digest("hex"), size: file.bytes.length },
      });
      const [uploadUrl, url] = [httpsUrl(slot.uploadUrl), httpsUrl(slot.hostedUrl)];
      if (!uploadUrl || !url) throw new WebsiteError("down", "Webflow sent an answer we could not read.");
      const form = multipart(slot.uploadDetails, file);
      let res: SafeResponse;
      try {
        // Goes to Webflow's storage, signed by the fields above. Our key is not sent there.
        res = await fetch(uploadUrl, { method: "POST", headers: { "content-type": form.type }, body: form.body, timeoutMs: 90_000 });
      } catch (e) {
        if (e instanceof UnreachableError) throw new WebsiteError("down", "Webflow's picture storage could not be reached.", e.message);
        throw e;
      }
      if (res.status < 200 || res.status >= 300) throw new WebsiteError(res.status >= 500 ? "down" : "refused", "Webflow did not take one of the pictures.", `storage status ${res.status}`);
      return { id: slot.id, url };
    },

    async start(mark, post) {
      const { items: left } = await client.call(itemsShape, items, { query: { slug: mark, limit: "1" } });
      if (left[0]?.fieldData.slug === mark) return left[0].id;
      const made = await client.call(itemShape, items, { method: "POST", query: strict, json: { isDraft: true, isArchived: false, fieldData: { ...(await fieldData(post)), slug: mark } } });
      return made.id;
    },

    async write(id, post, live) {
      const item = await client.call(itemShape, `${items}/${encodeURIComponent(id)}`, { method: "PATCH", query: strict, json: { isDraft: !live, isArchived: false, fieldData: await fieldData(post) } });
      const url = settings.collectionSlug ? httpsUrl(`${siteUrl}/${settings.collectionSlug}/${item.fieldData.slug ?? post.slug}`) : null;
      if (!live) return { url, live: Boolean(item.lastPublished) };
      const done = await client.call(z.object({ publishedItemIds: list(z.string()).default([]), errors: list(z.unknown()).default([]) }), `${items}/publish`, { method: "POST", json: { itemIds: [id] } });
      if (!done.publishedItemIds.includes(id)) throw new WebsiteError("refused", "Webflow saved the post but did not make it public. Check it in Webflow.", `errors ${done.errors.length}`);
      return { url, live: true };
    },
  };
}
