import { toMono16k } from "./audio";
import type { Settings } from "./settings";
import type { Segment } from "./types";

export interface Transcript {
  text: string;
  segments: Segment[];
}

export type Progress = (message: string) => void;

let worker: Worker | null = null;
const pending = new Map<string, { resolve: (t: Transcript) => void; reject: (e: Error) => void; progress: Progress }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
  const downloads = new Map<string, { loaded: number; total: number }>();
  worker.onmessage = (ev) => {
    const msg = ev.data;
    if (msg.type === "download") {
      downloads.set(msg.file, { loaded: msg.loaded ?? 0, total: msg.total ?? 0 });
      let got = 0;
      let all = 0;
      for (const d of downloads.values()) {
        got += d.loaded;
        all += d.total;
      }
      const mb = (n: number) => Math.round(n / 1e6);
      for (const p of pending.values()) p.progress(`Downloading the speech model once: ${mb(got)} of ${mb(all)} MB`);
      return;
    }
    const job = pending.get(msg.id);
    if (!job) return;
    if (msg.type === "started") return job.progress("Transcribing on this phone");
    pending.delete(msg.id);
    if (msg.type === "done") job.resolve({ text: msg.text, segments: msg.segments });
    else job.reject(new Error(msg.message));
  };
  return worker;
}

async function onDevice(id: string, blob: Blob, s: Settings, progress: Progress): Promise<Transcript> {
  progress("Preparing audio");
  const audio = await toMono16k(blob);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, progress });
    getWorker().postMessage({ id, model: s.deviceModel, language: s.language, audio }, [audio.buffer]);
  });
}

/** Any OpenAI style /audio/transcriptions endpoint that returns segments (OpenAI whisper-1, Groq). */
async function viaApi(blob: Blob, s: Settings, progress: Progress): Promise<Transcript> {
  progress("Sending audio to your transcription service");
  const form = new FormData();
  const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
  form.append("file", blob, `recording.${ext}`);
  form.append("model", s.sttModel);
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");
  if (s.language) form.append("language", s.language);
  const res = await fetch(`${s.sttBaseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${s.sttKey}` },
    body: form,
  });
  if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const segments: Segment[] = (data.segments ?? []).map((x: { start: number; end: number; text: string }) => ({
    start: x.start,
    end: x.end,
    text: x.text.trim(),
  }));
  return { text: (data.text ?? "").trim(), segments };
}

export function transcribe(id: string, blob: Blob, s: Settings, progress: Progress): Promise<Transcript> {
  if (s.transcriber === "api") {
    if (!s.sttKey) throw new Error("Add a transcription API key in Settings, or switch to on-device.");
    return viaApi(blob, s, progress);
  }
  return onDevice(id, blob, s, progress);
}
