// Settings stay in localStorage on this device. API keys never leave it except
// in the request to the provider the user chose.

export type Transcriber = "device" | "api";
export type Answerer = "off" | "openai" | "anthropic";

export interface Settings {
  transcriber: Transcriber;
  /** Whisper model used on the device. */
  deviceModel: string;
  /** Spoken language as an ISO code, or "" to detect it. */
  language: string;
  sttBaseUrl: string;
  sttKey: string;
  sttModel: string;
  answerer: Answerer;
  llmBaseUrl: string;
  llmKey: string;
  llmModel: string;
  anthropicKey: string;
  anthropicModel: string;
}

export const DEFAULTS: Settings = {
  transcriber: "device",
  deviceModel: "onnx-community/whisper-base",
  language: "",
  sttBaseUrl: "https://api.openai.com/v1",
  sttKey: "",
  sttModel: "whisper-1",
  answerer: "off",
  llmBaseUrl: "https://api.openai.com/v1",
  llmKey: "",
  llmModel: "gpt-4.1-mini",
  anthropicKey: "",
  anthropicModel: "claude-haiku-5-5",
};

const KEY = "heard.settings";

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
