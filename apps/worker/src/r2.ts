import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AppError } from "@growth-os/shared";

export interface ObjectStore {
  get(key: string): Promise<Buffer>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** A short-lived link the social provider can fetch (the bucket itself stays private). */
  signedGet(key: string, expiresInSeconds: number): Promise<string>;
}

/** What exporting and deleting a workspace need on top of reading and writing. */
export interface FileStore extends ObjectStore {
  /** Every key under a prefix (follows pages of results). */
  list(prefix: string): Promise<string[]>;
  /** Delete keys. A key that is already gone is not an error. */
  deleteMany(keys: string[]): Promise<void>;
}

/** Cloudflare R2 through its S3-compatible API. Credentials come from the environment only. */
export function r2FromEnv(env: NodeJS.ProcessEnv): FileStore {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    const missing = () => new AppError("INTERNAL_ERROR", "File storage is not configured yet. Nothing was changed.", 503);
    return {
      async get() {
        throw missing();
      },
      async put() {
        throw missing();
      },
      async signedGet() {
        throw missing();
      },
      async list() {
        throw missing();
      },
      async deleteMany() {
        throw missing();
      },
    };
  }
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  });
  return {
    async get(key) {
      const res = await client.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }));
      if (!res.Body) throw new AppError("NOT_FOUND", "The uploaded file could not be found.", 404);
      return Buffer.from(await res.Body.transformToByteArray());
    },
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key, Body: body, ContentType: contentType }));
    },
    async signedGet(key, expiresInSeconds) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }), { expiresIn: expiresInSeconds });
    },
    async list(prefix) {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const res = await client.send(new ListObjectsV2Command({ Bucket: R2_BUCKET_NAME, Prefix: prefix, ContinuationToken: token }));
        for (const o of res.Contents ?? []) if (o.Key) keys.push(o.Key);
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
    async deleteMany(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000);
        const res = await client.send(new DeleteObjectsCommand({ Bucket: R2_BUCKET_NAME, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }));
        // Quiet mode lists only the failures. A failure is never ignored: the caller retries the whole step.
        if (res.Errors && res.Errors.length > 0) {
          throw new AppError("INTERNAL_ERROR", `Could not delete ${res.Errors.length} file(s) from storage (${res.Errors[0]?.Code ?? "unknown"}).`, 502);
        }
      }
    },
  };
}
