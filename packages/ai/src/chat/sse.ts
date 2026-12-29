import { ProviderFailure } from "../ports";

/** The `data:` lines of a server-sent event stream, parsed. A broken stream is a failure, never a short answer. */
export async function* readEvents<T>(provider: string, res: Response): AsyncGenerator<T> {
  if (!res.body) throw new ProviderFailure(`${provider} returned no stream`, res.status, true);
  const decoder = new TextDecoder();
  const reader = res.body.getReader();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let parsed: T;
        try {
          parsed = JSON.parse(data) as T;
        } catch {
          throw new ProviderFailure(`${provider} sent a piece that could not be read`, null, false);
        }
        yield parsed;
      }
      if (done) break;
    }
  } catch (e) {
    if (e instanceof ProviderFailure) throw e;
    throw new ProviderFailure(`${provider} stream broke: ${e instanceof Error ? e.name : "error"}`, null, true);
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

/** Why a request never got an answer, for the server log: the error's name and, when fetch gives one, the network code. */
export function why(e: unknown): string {
  if (!(e instanceof Error)) return "error";
  const code = (e.cause as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? `${e.name} ${code}` : e.name;
}

export function httpFailure(provider: string, status: number, body: string): ProviderFailure {
  // Short, with anything that looks like a key removed: this text goes into the server log.
  const snippet = body.replace(/(sk-|AIza)[A-Za-z0-9_*.-]+/g, "[key]").replace(/\s+/g, " ").slice(0, 200);
  return new ProviderFailure(`${provider} returned ${status}: ${snippet}`, status, status === 429 || status >= 500);
}

/** Arguments a model wrote, or null when they are not an object. */
export function parseArgs(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = text.trim() ? JSON.parse(text) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
