import { createHash } from "node:crypto";
import type { SafeFetch, SafeRequest } from "../src/net-guard";

/** A stand-in for Webflow that keeps to its published rules (developers.webflow.com, Data API v2). Nothing leaves this computer. */
interface Field { id: string; slug: string; displayName: string; type: string; isRequired: boolean; isEditable: boolean; validations: unknown }
interface Item { id: string; lastPublished: string | null; lastUpdated: string; createdOn: string; isArchived: boolean; isDraft: boolean; fieldData: Record<string, unknown> }

const hex = (n: number) => n.toString(16).padStart(24, "0");
export const TOKEN = "test-key-0123456789abcdef";
export const SITE = hex(1);
export const BLOG = hex(2);
export const TOPICS = hex(3);
const field = (n: number, slug: string, displayName: string, type: string, isRequired = false, validations: unknown = null): Field => ({ id: hex(100 + n), slug, displayName, type, isRequired, isEditable: true, validations });

export function fakeWebflow() {
  let next = 1000;
  const now = () => new Date().toISOString();
  const item = (name: string, slug: string): Item => ({ id: hex(next++), lastPublished: now(), lastUpdated: now(), createdOn: now(), isArchived: false, isDraft: false, fieldData: { name, slug } });
  const state = {
    sites: [{ id: SITE, workspaceId: hex(9), createdOn: now(), displayName: "Harbour Coffee", shortName: "harbour-coffee", lastPublished: now() as string | null, customDomains: [{ id: hex(8), url: "harbour.example" }] }],
    fields: [
      field(1, "name", "Name", "PlainText", true), field(2, "slug", "Slug", "PlainText", true), field(3, "post-body", "Post Body", "RichText"),
      field(4, "post-summary", "Post Summary", "PlainText"), field(5, "main-image", "Main Image", "Image"), field(6, "thumbnail-image", "Thumbnail image", "Image"),
      field(7, "featured", "Featured?", "Switch"), field(8, "topic", "Category", "Reference", false, { collectionId: TOPICS }),
      field(9, "meta-title", "Meta title", "PlainText"), field(10, "meta-description", "Meta description", "PlainText"), field(11, "published-on", "Published on", "DateTime"),
    ] as Field[],
    items: { [BLOG]: [] as Item[], [TOPICS]: [item("Tips & tricks", "tips")] } as Record<string, Item[]>,
    assets: new Map<string, { hostedUrl: string; hash: string; stored: boolean }>(),
    calls: [] as { method: string; url: string; body: unknown; headers: Record<string, string> }[],
    /** Answers this instead, once, for the first call that matches. */
    fail: null as { match: RegExp; status: number; body?: unknown } | null,
  };

  const reply = (status: number, body: unknown) => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const refuse = (status: number, code: string, details: unknown[] = []) => reply(status, { code, message: code, externalReference: null, details });

  function invalid(data: Record<string, unknown>, all: boolean, self?: string): unknown[] {
    const out: unknown[] = [];
    const bad = (param: string, description: string) => out.push({ param, description });
    for (const [slug, v] of Object.entries(data)) {
      const f = state.fields.find((x) => x.slug === slug);
      if (!f) bad(slug, "Field not described in schema");
      else if (["PlainText", "RichText", "Option"].includes(f.type) && typeof v !== "string") bad(slug, "Expected a string");
      else if (f.type === "Image" && v !== null && !(v && typeof v === "object" && /^https:/.test(String((v as { url?: unknown }).url)))) bad(slug, "Expected an image");
      else if (f.type === "DateTime" && Number.isNaN(Date.parse(String(v)))) bad(slug, "Expected a date");
      else if (f.type === "Reference" && !state.items[TOPICS]!.some((i) => i.id === v)) bad(slug, "Referenced item not found");
    }
    for (const f of state.fields) if (f.isRequired && (all || f.slug in data) && !data[f.slug]) bad(f.slug, "Field is required");
    if (typeof data.slug === "string") {
      if (!/^[a-z0-9_-]{1,256}$/.test(data.slug)) bad("slug", "Invalid slug");
      else if (state.items[BLOG]!.some((i) => i.id !== self && i.fieldData.slug === data.slug)) bad("slug", `Unique value is already in database: '${data.slug}'`);
    }
    return out;
  }

  const fetch: SafeFetch = async (address, init: SafeRequest = {}) => {
    const url = new URL(address);
    const method = init.method ?? "GET";
    const headers = init.headers ?? {};
    const isJson = headers["content-type"] === "application/json";
    const body = (isJson ? JSON.parse(String(init.body)) : init.body) as Record<string, never>;
    state.calls.push({ method, url: address, body: isJson ? body : null, headers });
    if (state.fail?.match.test(`${method} ${url.pathname}`)) {
      const f = state.fail;
      state.fail = null;
      return reply(f.status, f.body ?? {});
    }

    if (url.hostname === "storage.example") {
      if (headers.authorization) return refuse(400, "key_sent_to_storage");
      const raw = init.body as Buffer;
      const text = raw.toString("latin1");
      const boundary = /boundary=(.+)$/.exec(headers["content-type"] ?? "")![1]!;
      const parts = text.split(`--${boundary}`).slice(1, -1).map((p) => ({ name: /name="([^"]*)"/.exec(p)![1]!, value: p.slice(p.indexOf("\r\n\r\n") + 4, -2) }));
      const asset = state.assets.get(parts.find((p) => p.name === "key")!.value);
      if (parts.at(-1)!.name !== "file" || !parts.some((p) => p.name === "Policy" && p.value === "signed==")) return { status: 403, headers: {}, body: "<Error/>" };
      if (createHash("md5").update(Buffer.from(parts.at(-1)!.value, "latin1")).digest("hex") !== asset!.hash) return { status: 400, headers: {}, body: "<Error>BadDigest</Error>" };
      asset!.stored = true;
      return { status: 201, headers: {}, body: "<PostResponse/>" };
    }

    if (url.hostname !== "api.webflow.com" || headers.authorization !== `Bearer ${TOKEN}`) return refuse(401, "not_authorized");
    const path = url.pathname.replace(/^\/v2\//, "").split("/");
    if (path[0] === "sites" && path.length === 1) return reply(200, { sites: state.sites });
    if (path[0] === "sites" && path[2] === "collections") {
      return reply(200, { collections: [{ id: TOPICS, displayName: "Categories", singularName: "Category", slug: "category" }, { id: BLOG, displayName: "Blog Posts", singularName: "Blog Post", slug: "post" }] });
    }
    if (path[0] === "sites" && path[2] === "assets" && method === "POST") {
      const id = hex(next++);
      const hostedUrl = `https://cdn.prod.website-files.com/${SITE}/${id}_${body.fileName}`;
      state.assets.set(id, { hostedUrl, hash: body.fileHash, stored: false });
      return reply(200, { id, contentType: "image/png", uploadUrl: "https://storage.example/", assetUrl: hostedUrl, hostedUrl, originalFileName: body.fileName, createdOn: now(), lastUpdated: now(), uploadDetails: { acl: "public-read", key: id, Policy: "signed==", success_action_status: "201", "content-type": "image/png" } });
    }
    if (path[0] === "assets") {
      const a = state.assets.get(path[1]!);
      return a?.stored ? reply(200, { id: path[1], hostedUrl: a.hostedUrl }) : refuse(404, "resource_not_found");
    }
    if (path[0] === "collections" && path.length === 2) return path[1] === BLOG ? reply(200, { id: BLOG, displayName: "Blog Posts", singularName: "Blog Post", slug: "post", fields: state.fields }) : reply(200, { id: TOPICS, displayName: "Categories", singularName: "Category", fields: state.fields.slice(0, 2) });

    const items = state.items[path[1]!];
    if (path[0] !== "collections" || path[2] !== "items" || !items) return refuse(404, "resource_not_found");
    if (path.length === 3 && method === "GET") {
      const [name, slug] = [url.searchParams.get("name"), url.searchParams.get("slug")];
      const found = items.filter((i) => (name === null || i.fieldData.name === name) && (slug === null || i.fieldData.slug === slug));
      return reply(200, { items: found, pagination: { limit: 100, offset: 0, total: found.length } });
    }
    if (path.length === 3 && method === "POST") {
      const data = body.fieldData as Record<string, unknown>;
      const details = invalid(data, true);
      if (details.length) return refuse(400, "validation_error", details);
      const made: Item = { ...item("", ""), lastPublished: null, isDraft: body.isDraft ?? false, fieldData: data };
      items.push(made);
      return reply(202, made);
    }
    if (path[3] === "publish") {
      if (!state.sites[0]!.lastPublished) return refuse(409, "conflict");
      const ids = body.itemIds as string[];
      for (const i of items) if (ids.includes(i.id)) Object.assign(i, { lastPublished: now(), isDraft: false });
      return reply(202, { publishedItemIds: ids.filter((x) => items.some((i) => i.id === x)), errors: [] });
    }
    const one = items.find((i) => i.id === path[3]);
    if (!one) return refuse(404, "resource_not_found");
    if (method === "PATCH") {
      const data = body.fieldData as Record<string, unknown>;
      const details = invalid(data, false, one.id);
      if (details.length) return refuse(400, "validation_error", details);
      Object.assign(one, { isDraft: body.isDraft ?? one.isDraft, lastUpdated: now(), fieldData: { ...one.fieldData, ...data } });
      return reply(200, one);
    }
    return refuse(404, "route_not_found");
  };
  return { state, fetch };
}
