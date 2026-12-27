/**
 * Browser side of a file upload: ask our server for a one-file upload address, send the file straight to
 * storage, then tell our server it finished so it can check the real size and type before recording it.
 * The server repeats every check, so the early checks here are only for friendly messages.
 */

import { UPLOAD_RULES, type UploadKind } from "@growth-os/shared";

export type BrandUploadKind = "logo" | "brand-cover" | "brand-asset" | "reference-image";

const RULES: Record<BrandUploadKind, { maxBytes: number; types: string[]; label: string }> = {
  logo: { maxBytes: 5 * 1024 * 1024, types: ["image/png", "image/jpeg", "image/webp"], label: "a PNG, JPG or WebP image up to 5 MB" },
  "brand-cover": { maxBytes: 10 * 1024 * 1024, types: ["image/png", "image/jpeg", "image/webp"], label: "a PNG, JPG or WebP image up to 10 MB" },
  "reference-image": { maxBytes: 20 * 1024 * 1024, types: ["image/png", "image/jpeg", "image/webp"], label: "a PNG, JPG or WebP image up to 20 MB" },
  "brand-asset": {
    maxBytes: 20 * 1024 * 1024,
    types: ["image/png", "image/jpeg", "image/webp", "application/pdf"],
    label: "a PNG, JPG, WebP or PDF file up to 20 MB",
  },
};

export interface UploadedFile {
  assetId: string;
  key: string;
  /** Public address of the file, or null while the media domain is not connected. */
  url: string | null;
}

/** The public address of a stored file, or null if the media domain is not set up yet. */
export function mediaUrl(key: string): string | null {
  const domain = process.env.NEXT_PUBLIC_MEDIA_DOMAIN;
  return domain ? `https://${domain}/${key}` : null;
}

export async function uploadBrandFile(kind: BrandUploadKind, file: File, brandId: string): Promise<UploadedFile> {
  const rule = RULES[kind];
  if (!rule.types.includes(file.type)) throw new Error(`Please choose ${rule.label}.`);
  if (file.size > rule.maxBytes) throw new Error(`That file is too large. Please choose ${rule.label}.`);

  const pre = await fetch("/api/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, contentType: file.type, size: file.size, brandId }),
  });
  const preJson = (await pre.json()) as { data?: { key: string; url: string; headers: Record<string, string> }; error?: { message: string } };
  if (!pre.ok || !preJson.data) throw new Error(preJson.error?.message ?? "Could not start the upload.");

  const put = await fetch(preJson.data.url, { method: "PUT", headers: preJson.data.headers, body: file });
  if (!put.ok) throw new Error("The upload did not finish. Please try again.");

  const conf = await fetch("/api/uploads/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: preJson.data.key, fileName: file.name }),
  });
  const confJson = (await conf.json()) as { data?: { assetId: string; key: string }; error?: { message: string } };
  if (!conf.ok || !confJson.data) throw new Error(confJson.error?.message ?? "The file did not pass our checks.");

  return { assetId: confJson.data.assetId, key: confJson.data.key, url: mediaUrl(confJson.data.key) };
}

/** Upload a picture, video or PDF that will be part of a post. Returns the id of the checked upload. */
export const uploadPostFile = (file: File, brandId: string) =>
  uploadChecked(file, brandId, file.type.startsWith("video/") ? "post-video" : file.type === "application/pdf" ? "pdf" : "post-image");

/** Upload a file for a task on the team board. Returns where it was stored, which is what gets attached. A video can only be part of a version. */
export const uploadTicketFile = (file: File, brandId: string) => uploadChecked(file, brandId, file.type.startsWith("video/") ? "ticket-video" : "ticket-file", true);

/** Upload a picture for a blog post. Returns the id of the checked upload. */
export const uploadBlogImage = (file: File, brandId: string) => uploadChecked(file, brandId, "blog-image");

async function uploadChecked(file: File, brandId: string, kind: UploadKind, wantPath = false): Promise<string> {
  const rule = UPLOAD_RULES[kind];
  if (!rule.types.includes(file.type)) throw new Error(`${file.name}: that file type is not allowed.`);
  if (file.size > rule.maxBytes) throw new Error(`${file.name} is over ${Math.round(rule.maxBytes / (1024 * 1024))} MB.`);

  const pre = await fetch("/api/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, contentType: file.type, size: file.size, brandId }),
  });
  const preJson = (await pre.json()) as { data?: { key: string; url: string; headers: Record<string, string> }; error?: { message: string } };
  if (!pre.ok || !preJson.data) throw new Error(preJson.error?.message ?? "Could not start the upload.");

  const put = await fetch(preJson.data.url, { method: "PUT", headers: preJson.data.headers, body: file });
  if (!put.ok) throw new Error("The upload did not finish. Please try again.");

  const conf = await fetch("/api/uploads/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: preJson.data.key, fileName: file.name }),
  });
  const confJson = (await conf.json()) as { data?: { assetId: string }; error?: { message: string } };
  if (!conf.ok || !confJson.data) throw new Error(confJson.error?.message ?? "The file did not pass our checks.");
  return wantPath ? preJson.data.key : confJson.data.assetId;
}
