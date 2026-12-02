import type { ClipRequest, MusicProvider, SpeechProvider, VideoProvider } from "./video";

const API = "https://generativelanguage.googleapis.com/v1beta";

/** The API's model names for each engine (preview builds). */
const VEO_MODEL: Record<string, string> = {
  "veo-3.1-standard": "veo-3.1-generate-preview",
  "veo-3.1-fast": "veo-3.1-fast-generate-preview",
  "veo-3.1-lite": "veo-3.1-lite-generate-preview",
};
const TTS_MODEL = "gemini-2.5-flash-preview-tts";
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

/** Veo through the Gemini API. The key travels in a header only, never in a URL or a log. */
export function googleVideoProvider(apiKey: string, fetchImpl: typeof fetch = fetch): VideoProvider {
  const headers = { "x-goog-api-key": apiKey, "Content-Type": "application/json" };
  return {
    async start(req: ClipRequest, signal) {
      const model = VEO_MODEL[req.engine];
      if (!model) throw new Error(`Unknown engine ${req.engine}`);
      const prompt = req.negative ? `${req.prompt}\n\nDo not include: ${req.negative}.` : req.prompt;
      const res = await fetchImpl(`${API}/models/${model}:predictLongRunning`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          instances: [{ prompt }],
          parameters: { aspectRatio: req.aspectRatio, resolution: req.resolution, durationSeconds: Number(req.seconds), personGeneration: "allow_all" },
        }),
        signal,
      });
      if (!res.ok) throw new Error(classify(res.status, await res.text()));
      const body = (await res.json()) as { name?: string };
      if (!body.name) throw new Error("the video service returned no operation");
      return body.name;
    },
    async poll(operation, signal) {
      const res = await fetchImpl(`${API}/${operation}`, { headers: { "x-goog-api-key": apiKey }, signal });
      if (!res.ok) throw new Error(classify(res.status, await res.text()));
      const b = (await res.json()) as {
        done?: boolean;
        error?: { code?: number; message?: string };
        response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[] } };
      };
      if (b.error) return { done: true, error: classify(b.error.code ?? 500, b.error.message ?? "failed") };
      if (!b.done) return { done: false };
      return { done: true, uri: b.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri };
    },
    async download(uri, signal) {
      const res = await fetchImpl(uri, { headers: { "x-goog-api-key": apiKey }, redirect: "follow", signal });
      if (!res.ok) throw new Error(`download failed (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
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

export function googleSpeechProvider(apiKey: string, fetchImpl: typeof fetch = fetch): SpeechProvider {
  return {
    async speak({ script, voice }, signal) {
      const directed =
        "Read the following as a confident, unhurried voiceover for a short marketing video. Even pace, natural pauses at the punctuation, no hard sell and no announcer energy. Read only the text itself, do not describe it:\n\n" +
        script;
      const body = (await interactions(apiKey, fetchImpl, { model: TTS_MODEL, input: directed, response_format: { type: "audio" }, generation_config: { speech_config: [{ voice }] } }, signal)) as {
        usage?: { total_tokens?: number; totalTokens?: number };
      };
      const pcm = new Uint8Array(Buffer.from(findAudioBase64(body), "base64"));
      // The price is token based and tiny; when the service does not report tokens, assume a generous figure.
      const tokens = Number(body.usage?.total_tokens ?? body.usage?.totalTokens) || Math.ceil(script.length / 2);
      return { wav: pcmToWav(pcm), tokens };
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
      const isWav = raw.length > 4 && String.fromCharCode(raw[0]!, raw[1]!, raw[2]!, raw[3]!) === "RIFF";
      return { audio: raw, ext: isWav ? "wav" : "mp3" };
    },
  };
}
