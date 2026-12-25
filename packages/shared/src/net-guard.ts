import { lookup, type LookupAddress, type LookupOptions } from "node:dns";
import { request } from "node:https";
import { isIP } from "node:net";
import { AppError } from "./errors";

/**
 * Talking to a website whose address a customer typed (server code only, import as "@growth-os/shared/src/net-guard").
 * Someone could point us at our own network, so a name may only lead to public addresses. safeRequest checks that at the
 * moment of connecting, on the very address it connects to: a name that changes its answer in between gains nothing.
 */

/** True for every address that is not plainly on the public internet, and for anything that is not an address. */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(v) === 4) {
    const [a, b] = v.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 198 && (b === 18 || b === 19)) || // network tests
      a >= 224 // multicast and reserved
    );
  }
  if (isIP(v) === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateAddress(mapped[1]!);
    // Public addresses all start with 2 or 3. Left out of those: the ranges that carry an IPv4 address inside.
    const [first = "", second = ""] = v.split(":");
    return !/^[23][0-9a-f]{3}$/.test(first) || first === "2002" || (first === "2001" && (second === "" || second === "0"));
  }
  return true;
}

export interface SafeRequest {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: Buffer | string;
  timeoutMs?: number;
  maxBytes?: number;
}
export interface SafeResponse {
  status: number;
  /** Names in small letters. */
  headers: Record<string, string>;
  body: string;
}
export type SafeFetch = (url: string, init?: SafeRequest) => Promise<SafeResponse>;

/** The website could not be reached or did not answer in time. Trying again later may help. */
export class UnreachableError extends Error {}

const refuse = () => new AppError("VALIDATION_ERROR", "That web address is not allowed.", 400);

type LookupDone = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
function publicLookup(host: string, options: LookupOptions, done: LookupDone) {
  lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err, "");
    if (found.length === 0 || found.some((f) => isPrivateAddress(f.address))) return done(Object.assign(new Error("private address"), { code: "EPRIVATE" }), "");
    if (options.all) done(null, found);
    else done(null, found[0]!.address, found[0]!.family);
  });
}

/** One https request. Redirects are not followed: the caller sees them and decides. */
export const safeRequest: SafeFetch = (address, init = {}) =>
  new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return reject(new AppError("VALIDATION_ERROR", "That web address is not valid.", 400));
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // An address written as numbers never goes through the lookup, so it is checked here.
    if (url.protocol !== "https:" || url.username || url.password || host === "localhost" || /\.(localhost|internal|local)$/.test(host) || (isIP(host) && isPrivateAddress(host))) {
      return reject(refuse());
    }
    const { method = "GET", headers = {}, body, timeoutMs = 10_000, maxBytes = 2_000_000 } = init;
    const req = request(
      url,
      {
        method,
        lookup: publicLookup as never,
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "user-agent": "GrowthOS/1.0", ...headers, ...(body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) }) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) return req.destroy(new Error("answer too large"));
          chunks.push(c);
        });
        res.on("error", (e) => reject(new UnreachableError(e.message)));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : (v ?? "")])),
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "EPRIVATE" ? refuse() : new UnreachableError(e.message)));
    req.end(body);
  });
