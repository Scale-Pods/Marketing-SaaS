import sharp from "sharp";
import { AppError, MAX_IMAGE_SIDE, RATIO_VALUE, type StudioRatio } from "@growth-os/shared";

const THUMB_SIDE = 512;

export interface FinishedImage {
  /** The branded copy that is posted. */
  stamped: Buffer;
  /** The same picture without the logo, kept so it can be re-stamped later. */
  raw: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  stamped_ok: boolean;
}

/** Crop to the exact ratio (centre) and keep the longest side within the platform limit. Never enlarges. */
export async function cropToRatio(input: Uint8Array, ratio: StudioRatio): Promise<{ buffer: Buffer; width: number; height: number }> {
  try {
    const img = sharp(input, { failOn: "error" }).rotate();
    const meta = await img.metadata();
    const w0 = meta.width ?? 0;
    const h0 = meta.height ?? 0;
    if (!w0 || !h0) throw new Error("no size");
    const r = RATIO_VALUE[ratio];
    let w = w0;
    let h = Math.round(w0 / r);
    if (h > h0) {
      h = h0;
      w = Math.round(h0 * r);
    }
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const { data, info } = await img.resize({ width: tw, height: th, fit: "cover", position: "centre" }).jpeg({ quality: 92, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height };
  } catch {
    throw new AppError("PROVIDER_ERROR", "The image service returned a file we could not read.", 502);
  }
}

/**
 * Put the brand's logo in the top-left corner: 18% of the image width (at most 260 px), 3.5% margin.
 * Done here in the worker with sharp (the old in-database WASM approach was unreliable).
 */
export async function stampLogo(image: Buffer, width: number, logo: Buffer | null): Promise<{ buffer: Buffer; stamped: boolean }> {
  if (!logo) return { buffer: image, stamped: false };
  try {
    const target = Math.min(260, Math.round(width * 0.18));
    const margin = Math.round(width * 0.035);
    const mark = await sharp(logo, { failOn: "error" }).resize({ width: target, withoutEnlargement: false }).png().toBuffer();
    const buffer = await sharp(image).composite([{ input: mark, top: margin, left: margin }]).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
    return { buffer, stamped: true };
  } catch {
    // A broken logo file must not lose the generated picture: keep it unstamped and say so.
    return { buffer: image, stamped: false };
  }
}

export async function thumbnail(image: Buffer): Promise<Buffer> {
  return sharp(image).resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
}

/** The same picture cut to another shape, with the logo put on again so it is never cut off. */
export async function cutImage(input: Uint8Array, ratio: StudioRatio, logo: Buffer | null): Promise<{ image: Buffer; thumb: Buffer; width: number; height: number }> {
  const c = await cropToRatio(input, ratio);
  const image = (await stampLogo(c.buffer, c.width, logo)).buffer;
  return { image, thumb: await thumbnail(image), width: c.width, height: c.height };
}

export async function finishImage(input: Uint8Array, ratio: StudioRatio, logo: Buffer | null): Promise<FinishedImage> {
  const cropped = await cropToRatio(input, ratio);
  const s = await stampLogo(cropped.buffer, cropped.width, logo);
  return { stamped: s.buffer, raw: cropped.buffer, thumb: await thumbnail(s.buffer), width: cropped.width, height: cropped.height, stamped_ok: s.stamped };
}
