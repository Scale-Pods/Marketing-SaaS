import { SPEECH_MODEL, type ClipRequest, type MusicProvider, type SpeechProvider, type VideoProvider } from "./video";

const API = "https://generativelanguage.googleapis.com/v1beta";

/** Video engines this provider knows (Gemini Omni; the Veo preview models were shut down on 2026-10-22). */
const OMNI_MODELS = new Set<string>(["gemini-omni-1.2-flash"]);
/** How the voiceover is delivered. Sent beside the script, so it is never read aloud. */
const TTS_STYLE = "confident, unhurried voiceover for a short marketing video; even pace, natural pauses at the punctuation, no hard sell";
const MUSIC_MODEL = "lyria-3-clip-preview";
const PCM = { rate: 24_000, channels: 1, bits: 16 };

/** Tag a failure so the caller can show an actionable message (out of credit is a different fix from try again). */
function classify(status: number, body: string): string {
  const b = body.replace(/\s+/g, " ").slice(0, 200);
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|billing|insufficient|out of credit/i.test(body)) return `QUOTA_EXCEEDED: ${b}`;
  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED/i.test(body)) return `AUTH_FAILED: ${b}`;
  if (/safety|blocked|policy|PROHIBITED_CONTENT/i.test(body)) return `SAFETY_BLOCKED: ${b}`;
  return `${status}: ${b}`;
}

/**
 * Gemini Omni video through the Interactions API (Veo 3.1's preview models were shut down on 2026-10-22).
 * The request is one call that returns the finished video (inline, or a file to fetch), not a start-then-poll operation. To keep
 * the same start / poll / download shape as every other provider, `start` launches the call in the background and `poll` reports
 * when it settled. The key travels in a header only, never in a URL or a log.
 */
type Settled = { state: "pending" } | { state: "ok"; bytes: Uint8Array } | { state: "error"; message: string };

interface VideoPart {
  data?: string;
  uri?: string;
}

/** Find the first video part in an interaction (`steps[].content[]`, with a defensive deep search for other layouts). */
function findVideoPart(body: unknown): VideoPart | undefined {
  const seen = new Set<unknown>();
  const stack: unknown[] = [body];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    const o = node as Record<string, unknown>;
    const mime = typeof o.mime_type === "string" ? o.mime_type : typeof o.mimeType === "string" ? o.mimeType : "";
    if (o.type === "video" || mime.startsWith("video/")) {
      const data = typeof o.data === "string" && o.data.length > 1024 ? o.data : undefined;
      const uri = typeof o.uri === "string" ? o.uri : undefined;
      if (data || uri) return { data, uri };
    }
    for (const v of Object.values(o)) if (v && typeof v === "object") stack.push(v);
  }
  return undefined;
}

/** What the service said when it made no video: its error list, or the status. Never the key, never user text. */
function describeNoVideo(body: unknown): string {
  const b = body as { status?: string; errors?: { code?: string; message?: string }[]; error?: { message?: string } };
  const errs = (b.errors ?? []).map((e) => `${e.code ?? ""} ${e.message ?? ""}`.trim()).filter(Boolean);
  if (b.error?.message) errs.push(b.error.message);
  return classify(200, `status=${b.status ?? "unknown"} ${errs.join("; ")}`.slice(0, 300));
}

export function googleVideoProvider(apiKey: string, fetchImpl: typeof fetch = fetch): VideoProvider {
  const jobs = new Map<string, Settled>();
  let n = 0;

  async function fetchFile(uri: string, signal: AbortSignal): Promise<Uint8Array> {
    // A file is ready when its state is ACTIVE; the download link is only good after that.
    const id = /files\/([A-Za-z0-9_-]+)/.exec(uri)?.[1];
    if (id) {
      for (let i = 0; i < 60; i++) {
        const r = await fetchImpl(`${API}/files/${id}`, { headers: { "x-goog-api-key": apiKey }, signal });
        if (!r.ok) throw new Error(classify(r.status, await r.text()));
        const state = ((await r.json()) as { state?: string }).state;
        if (!state || state === "ACTIVE") break;
        if (state === "FAILED") throw new Error("the video file could not be prepared");
        await new Promise((res) => setTimeout(res, 3000));
      }
    }
    const res = await fetchImpl(uri.includes("alt=media") ? uri : `${uri}${uri.includes("?") ? "&" : "?"}alt=media`, { headers: { "x-goog-api-key": apiKey }, redirect: "follow", signal });
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async function run(req: ClipRequest): Promise<Uint8Array> {
    const signal = AbortSignal.timeout(8 * 60_000);
    if (!OMNI_MODELS.has(req.engine)) throw new Error(`Unknown engine ${req.engine}`);
    const prompt = req.negative ? `${req.prompt}\n\nDo not include: ${req.negative}.` : req.prompt;
    const res = await fetchImpl(`${API}/interactions`, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: req.engine,
        input: prompt,
        response_format: { type: "video", aspect_ratio: req.aspectRatio, resolution: req.resolution, duration: `${req.seconds}s`, delivery: "uri" },
      }),
      signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(classify(res.status, text));
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error("the video service sent something we could not read");
    }
    const part = findVideoPart(body);
    if (!part) throw new Error(describeNoVideo(body));
    if (part.data) return new Uint8Array(Buffer.from(part.data, "base64"));
    return fetchFile(part.uri!, signal);
  }

  return {
    async start(req) {
      const id = `omni-${++n}-${Date.now()}`;
      jobs.set(id, { state: "pending" });
      run(req).then(
        (bytes) => jobs.set(id, { state: "ok", bytes }),
        (e) => jobs.set(id, { state: "error", message: e instanceof Error ? e.message : String(e) }),
      );
      return id;
    },
    async poll(operation) {
      const j = jobs.get(operation);
      if (!j) return { done: true, error: "the video request was lost (the worker restarted)" };
      if (j.state === "pending") return { done: false };
      if (j.state === "error") {
        jobs.delete(operation);
        return { done: true, error: j.message };
      }
      return { done: true, uri: `memory:${operation}` };
    },
    async download(uri) {
      const id = uri.replace(/^memory:/, "");
      const j = jobs.get(id);
      jobs.delete(id);
      if (!j || j.state !== "ok") throw new Error("the finished video is no longer available");
      return j.bytes;
    },
  };
}

/** Audio can sit in different places in the response; find the first big base64 string. */
function findAudioBase64(body: unknown): string {
  const seen = new Set<unknown>();
  const stack: unknown[] = [body];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    const o = node as Record<string, unknown>;
    const inline = (o.inlineData ?? o.inline_data) as { data?: unknown } | undefined;
    for (const c of [o.data, o.audioData, inline?.data]) if (typeof c === "string" && c.length > 1024) return c;
    for (const v of Object.values(o)) if (v && typeof v === "object") stack.push(v);
  }
  throw new Error("no audio in the response");
}

/** 16-bit mono PCM to a WAV file. */
export function pcmToWav(pcm: Uint8Array): Uint8Array {
  const byteRate = (PCM.rate * PCM.channels * PCM.bits) / 8;
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(PCM.channels, 22);
  h.writeUInt32LE(PCM.rate, 24);
  h.writeUInt32LE(byteRate, 28);
  h.writeUInt16LE((PCM.channels * PCM.bits) / 8, 32);
  h.writeUInt16LE(PCM.bits, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return new Uint8Array(Buffer.concat([h, Buffer.from(pcm)]));
}

async function interactions(apiKey: string, fetchImpl: typeof fetch, payload: unknown, signal?: AbortSignal): Promise<unknown> {
  const res = await fetchImpl(`${API}/interactions`, { method: "POST", headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" }, body: JSON.stringify(payload), signal });
  if (!res.ok) throw new Error(classify(res.status, await res.text()));
  return res.json();
}

const isWavFile = (b: Uint8Array) => b.length > 4 && String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!) === "RIFF";

export function googleSpeechProvider(apiKey: string, fetchImpl: typeof fetch = fetch): SpeechProvider {
  return {
    async speak({ script, voice }, signal) {
      const input = [{ type: "user_input", content: [{ type: "text", text: script, annotations: [{ type: "speech_metadata", style: TTS_STYLE }] }] }];
      const body = (await interactions(apiKey, fetchImpl, { model: SPEECH_MODEL, input, response_format: { type: "audio" }, generation_config: { speech_config: [{ voice }] } }, signal)) as {
        usage?: { total_tokens?: number; totalTokens?: number };
      };
      const audio = new Uint8Array(Buffer.from(findAudioBase64(body), "base64"));
      // The price is token based and tiny; when the service does not report tokens, assume a generous figure.
      const tokens = Number(body.usage?.total_tokens ?? body.usage?.totalTokens) || Math.ceil(script.length / 2);
      // 3.8 returns a finished WAV; anything headerless is raw PCM and gets the header here.
      return { wav: isWavFile(audio) ? audio : pcmToWav(audio), tokens };
    },
  };
}

export function googleMusicProvider(apiKey: string, fetchImpl: typeof fetch = fetch): MusicProvider {
  return {
    async compose({ prompt }, signal) {
      const directed = `${prompt}. Instrumental only, no vocals and no lyrics. Consistent throughout with no abrupt changes, mixed to sit underneath a spoken voiceover rather than in front of it.`;
      const body = await interactions(apiKey, fetchImpl, { model: MUSIC_MODEL, input: directed, response_format: { type: "audio" } }, signal);
      const raw = new Uint8Array(Buffer.from(findAudioBase64(body), "base64"));
      // A clip arrives as a finished audio file (WAV starts with RIFF), otherwise treat it as MP3.
      return { audio: raw, ext: isWavFile(raw) ? "wav" : "mp3" };
    },
  };
}
