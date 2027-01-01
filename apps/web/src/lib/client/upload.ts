/**
 * Browser side of a file upload: ask our server for a one-file upload address, send the file straight to
 * storage, then tell our server it finished so it can check the real size and type before recording it.
 * The server repeats every check, so the early checks here are only for friendly messages.
 */

import { ASK_LIMITS, MAX_IMAGE_SIDE, UPLOAD_RULES, type UploadKind } from "@growth-os/shared";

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

/** A picture or a PDF to make a post from, on the Create screen. Returns where it was stored. */
export async function uploadCreateFile(file: File, brandId: string): Promise<string> {
  return file.type === "application/pdf" ? uploadChecked(file, brandId, "pdf", true) : (await uploadBrandFile("reference-image", file, brandId)).key;
}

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

/** A large picture is shrunk here before it is sent: the model reads it smaller anyway, and it costs less. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`${file.name} could not be read as a picture.`);
  });
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= 3 * 1024 * 1024) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return file;
  // JPEG has no see-through parts: paint them white, not black
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88));
  return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.[a-z0-9]+$/i, ".jpg"), { type: "image/jpeg" }) : file;
}

/**
 * Upload a picture or PDF to go with a question in Ask AI. There is no confirm step: the server checks the file when
 * the question is sent, and it is kept with that private chat rather than with the workspace's media.
 */
export async function uploadChatFile(chosen: File): Promise<{ key: string; name: string; size: number; contentType: string }> {
  const rule = UPLOAD_RULES["chat-file"];
  if (!rule.types.includes(chosen.type)) throw new Error(`${chosen.name}: attach a PNG, JPG or WebP picture, or a PDF.`);
  const file = await shrink(chosen);
  const limit = file.type === "application/pdf" ? ASK_LIMITS.maxPdfBytes : ASK_LIMITS.maxImageBytes;
  if (file.size > limit) throw new Error(`${file.name} is over ${Math.round(limit / (1024 * 1024))} MB.`);

  const pre = await fetch("/api/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "chat-file", contentType: file.type, size: file.size }),
  });
  const preJson = (await pre.json()) as { data?: { key: string; url: string; headers: Record<string, string> }; error?: { message: string } };
  if (!pre.ok || !preJson.data) throw new Error(preJson.error?.message ?? "Could not start the upload.");
  const put = await fetch(preJson.data.url, { method: "PUT", headers: preJson.data.headers, body: file });
  if (!put.ok) throw new Error("The upload did not finish. Please try again.");
  return { key: preJson.data.key, name: file.name, size: file.size, contentType: file.type };
}
