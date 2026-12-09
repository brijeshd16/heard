// Runs Whisper in a worker so the page stays responsive while it transcribes.
// The model downloads once and the browser keeps it in its cache.

import { type AutomaticSpeechRecognitionPipeline, pipeline } from "@huggingface/transformers";

interface Job {
  id: string;
  model: string;
  language: string;
  audio: Float32Array;
}

let loaded: { model: string; asr: Promise<AutomaticSpeechRecognitionPipeline> } | null = null;

function load(model: string) {
  if (loaded?.model !== model) {
    const asr = pipeline("automatic-speech-recognition", model, {
      dtype: { encoder_model: "q8", decoder_model_merged: "q8" },
      device: "wasm",
      progress_callback: (p: { status: string; file?: string; progress?: number; loaded?: number; total?: number }) => {
        if (p.status === "progress") self.postMessage({ type: "download", file: p.file, loaded: p.loaded, total: p.total });
      },
    }) as Promise<AutomaticSpeechRecognitionPipeline>;
    loaded = { model, asr };
  }
  return loaded.asr;
}

self.onmessage = async (ev: MessageEvent<Job>) => {
  const { id, model, language, audio } = ev.data;
  try {
    const asr = await load(model);
    self.postMessage({ type: "started", id });
    const out = await asr(audio, {
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
      ...(language ? { language, task: "transcribe" } : {}),
    });
    const result = Array.isArray(out) ? out[0] : out;
    const chunks = (result as { chunks?: { timestamp: [number, number | null]; text: string }[] }).chunks ?? [];
    const segments = chunks
      .map((c) => ({ start: c.timestamp[0] ?? 0, end: c.timestamp[1] ?? c.timestamp[0] ?? 0, text: c.text.trim() }))
      .filter((s) => s.text);
    self.postMessage({ type: "done", id, text: result.text.trim(), segments });
  } catch (err) {
    self.postMessage({ type: "error", id, message: err instanceof Error ? err.message : String(err) });
  }
};
