// Phones get unreliable live speech recognition (it fights the recorder for the mic, stops on
// silence, and dies with the screen), so on mobile the audio itself is sent to the server in
// short pieces while the meeting runs and the server's text becomes the transcript.

export type ChunkText = { index: number; start: number; end: number; text: string; failed?: boolean; error?: string };
type Segment = { start: number; text: string };

// Two minutes stays far below the ~4.5MB a Vercel function accepts even if a phone ignores the bitrate hint.
const CHUNK_SECONDS = 120;
const RETRIES = 2;

export function isMobileBrowser() {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  // iPadOS reports itself as a Mac; touch points give it away.
  return /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

function extension(type: string) {
  if (type.includes("mp4")) return "mp4";
  if (type.includes("ogg")) return "ogg";
  return "webm";
}

function recorderOptions(): MediaRecorderOptions {
  const types = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"];
  const mimeType = types.find((type) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(type));
  return { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 };
}

async function upload(blob: Blob, type: string, index: number, prompt: string): Promise<string> {
  let lastError = "";
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    const form = new FormData();
    form.append("audio", new File([blob], `part-${index + 1}.${extension(type)}`, { type: type.split(";", 1)[0] }));
    if (prompt) form.append("prompt", prompt);
    try {
      const response = await fetch("/api/transcribe", { method: "POST", body: form });
      const result = await response.json().catch(() => ({})) as { text?: string; error?: string };
      if (response.ok) return (result.text || "").trim();
      lastError = result.error || `HTTP ${response.status}`;
      if ([400, 401, 402, 403, 413, 429].includes(response.status)) break;
    } catch (reason) {
      lastError = reason instanceof Error ? reason.message : "네트워크 오류";
    }
    await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
  }
  throw new Error(lastError || "음성을 글자로 바꾸지 못했어요.");
}

// Quiet voices (someone far from the phone, a soft speaker) are lifted before the pieces are
// recorded. The compressor evens out loud and soft speech and, per the Web Audio spec, adds its own
// makeup gain (about 18 dB with these settings), so the extra gain stays small to spare the hiss;
// a hard limiter keeps peaks from clipping. Without Web Audio the microphone goes through untouched.
function boostVoice(stream: MediaStream): { stream: MediaStream; close: () => void } {
  const Context = typeof window === "undefined" ? undefined : window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return { stream, close: () => undefined };
  try {
    const context = new Context();
    const source = context.createMediaStreamSource(stream);
    const even = context.createDynamicsCompressor();
    even.threshold.value = -40;
    even.knee.value = 18;
    even.ratio.value = 4;
    even.attack.value = 0.005;
    even.release.value = 0.3;
    const lift = context.createGain();
    lift.gain.value = 1.4;
    const limit = context.createDynamicsCompressor();
    limit.threshold.value = -4;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.001;
    limit.release.value = 0.1;
    const out = context.createMediaStreamDestination();
    source.connect(even).connect(lift).connect(limit).connect(out);
    void context.resume().catch(() => undefined);
    return { stream: out.stream, close: () => void context.close().catch(() => undefined) };
  } catch {
    return { stream, close: () => undefined };
  }
}

export class ChunkTranscriber {
  private recorder: MediaRecorder | null = null;
  private jobs: Promise<ChunkText>[] = [];
  private index = 0;
  private chunkStart = 0;
  private cancelled = false;
  private lastTick = 0;

  private boosted: { stream: MediaStream; close: () => void };

  constructor(stream: MediaStream, private prompt: () => string) {
    this.boosted = boostVoice(stream);
  }

  start(at: number) {
    this.lastTick = at;
    this.begin(at);
  }

  // Called once a second with the meeting clock; starts the next piece before ending the last, so nothing falls between.
  tick(at: number) {
    this.lastTick = at;
    if (this.recorder?.state === "recording" && at - this.chunkStart >= CHUNK_SECONDS) {
      const previous = this.recorder;
      this.begin(at);
      previous.stop();
    }
  }

  pause() {
    if (this.recorder?.state === "recording") this.recorder.pause();
  }

  resume() {
    if (this.recorder?.state === "paused") this.recorder.resume();
  }

  finish(): Promise<ChunkText[]> {
    const last = this.recorder;
    this.recorder = null;
    const stopped = last && last.state !== "inactive"
      ? new Promise<void>((resolve) => {
        last.addEventListener("stop", () => setTimeout(resolve, 0), { once: true });
        last.stop();
      })
      : Promise.resolve();
    return stopped.then(() => {
      this.boosted.close();
      return Promise.all(this.jobs);
    }).then((pieces) => pieces.sort((a, b) => a.index - b.index));
  }

  cancel() {
    this.cancelled = true;
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    this.recorder = null;
    this.boosted.close();
  }

  private begin(at: number) {
    const recorder = new MediaRecorder(this.boosted.stream, recorderOptions());
    const parts: Blob[] = [];
    const index = this.index++;
    const start = at;
    this.chunkStart = at;
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data);
    };
    recorder.onstop = () => {
      if (this.cancelled) return;
      const end = Math.max(start, this.lastTick);
      const type = recorder.mimeType || "audio/webm";
      const blob = new Blob(parts, { type });
      this.jobs.push(blob.size
        ? upload(blob, type, index, this.prompt()).then((text) => ({ index, start, end, text }), (reason: unknown) => ({ index, start, end, text: "", failed: true, error: reason instanceof Error ? reason.message : undefined }))
        : Promise.resolve({ index, start, end, text: "" }));
    };
    recorder.start(1000);
    this.recorder = recorder;
  }
}

// Server text comes back per piece; sentences are spread over the piece's time so the transcript view keeps rough timestamps.
export function segmentsFromChunks(pieces: ChunkText[], duration: number): Segment[] {
  const segments: Segment[] = [];
  pieces.forEach((piece, position) => {
    const text = piece.text.trim();
    if (!text) return;
    const next = pieces[position + 1];
    const end = Math.max(piece.start + 1, Math.min(next ? next.start : duration, piece.end || duration));
    const sentences = text.split(/(?<=[.?!。？！])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
    const total = sentences.reduce((sum, sentence) => sum + sentence.length, 0) || 1;
    let offset = 0;
    for (const sentence of sentences) {
      segments.push({ start: Math.round(piece.start + ((end - piece.start) * offset) / total), text: sentence });
      offset += sentence.length;
    }
  });
  return segments;
}
