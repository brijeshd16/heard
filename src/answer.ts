// Writes an answer from the passages search found, then checks it.

import { type CheckedSentence, checkAnswer } from "./receipts";
import type { Settings } from "./settings";
import type { Hit } from "./types";

export interface Answer {
  sentences: CheckedSentence[];
  hits: Hit[];
}

const SYSTEM = `You answer questions about the user's own voice notes.
Use only the numbered passages you are given. Each passage is something the user said, with the date and time.
After every sentence put the passage numbers it relies on in square brackets, like [2] or [1, 3].
Copy names, numbers and dates exactly as the passages have them.
If the passages don't answer the question, say "I couldn't find that in your recordings." and stop.
Write plainly in two to five short sentences. Speak to the user as "you".`;

export function describeTime(t: number): string {
  return new Date(t).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function buildPrompt(question: string, hits: Hit[], now: number = Date.now()): string {
  const lines = hits.map((h, i) => `[${i + 1}] ${describeTime(h.createdAt)}: ${h.text}`);
  return `Today is ${describeTime(now)}.\n\nPassages:\n${lines.join("\n")}\n\nQuestion: ${question}`;
}

async function callOpenAI(s: Settings, prompt: string): Promise<string> {
  const res = await fetch(`${s.llmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.llmKey}` },
    body: JSON.stringify({
      model: s.llmModel,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`The model returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

async function callAnthropic(s: Settings, prompt: string): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": s.anthropicKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: s.anthropicModel,
      max_tokens: 600,
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`Claude returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.content ?? []).map((b: { type: string; text?: string }) => (b.type === "text" ? b.text : "")).join("");
}

export async function answer(question: string, hits: Hit[], s: Settings): Promise<Answer> {
  if (!hits.length) {
    return { hits, sentences: [{ text: "I couldn't find that in your recordings.", cites: [], ok: true }] };
  }
  const prompt = buildPrompt(question, hits);
  const text = s.answerer === "anthropic" ? await callAnthropic(s, prompt) : await callOpenAI(s, prompt);
  return { hits, sentences: checkAnswer(text, hits.map((h) => h.text)) };
}
