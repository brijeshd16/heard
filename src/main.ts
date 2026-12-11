import "./style.css";
import { answer, describeTime } from "./answer";
import { formatClock } from "./audio";
import * as db from "./db";
import { decryptBackup, encryptBackup, type EncryptedBackup } from "./crypto";
import { entriesToMarkdown } from "./export";
import { Recorder } from "./recorder";
import { search } from "./search";
import { DEFAULTS, loadSettings, type Settings, saveSettings } from "./settings";
import { transcribe } from "./transcribe";
import type { Entry, Hit } from "./types";

// Small DOM helper: h("div.card", { onclick }, "text", child)
type Attrs = Record<string, unknown>;
function h<K extends keyof HTMLElementTagNameMap>(tag: K | `${K}.${string}`, attrs: Attrs = {}, ...kids: (Node | string | null | false)[]) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name as K);
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  for (const kid of kids) if (kid) el.append(kid);
  return el;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
let settings: Settings = loadSettings();
const recorder = new Recorder();
const progress = new Map<string, string>();
let view: "record" | "ask" | "timeline" | "settings" = "record";

// ---------- playback ----------

const player = new Audio();
let playingUrl = "";

async function play(entryId: string, start = 0) {
  const blob = await db.getAudio(entryId);
  if (!blob) return toast("This entry has no audio.");
  if (playingUrl) URL.revokeObjectURL(playingUrl);
  playingUrl = URL.createObjectURL(blob);
  player.src = playingUrl;
  player.addEventListener("loadedmetadata", () => (player.currentTime = Math.max(0, start - 0.3)), { once: true });
  await player.play();
}

// ---------- transcription queue ----------

let working = false;

async function work() {
  if (working) return;
  working = true;
  try {
    for (;;) {
      const next = (await db.allEntries()).reverse().find((e) => e.status === "queued" || e.status === "transcribing");
      if (!next) break;
      const blob = await db.getAudio(next.id);
      if (!blob) {
        await db.putEntry({ ...next, status: "failed", error: "Audio is missing." });
        continue;
      }
      await db.putEntry({ ...next, status: "transcribing" });
      render();
      try {
        const t = await transcribe(next.id, blob, settings, (msg) => {
          progress.set(next.id, msg);
          updateProgress(next.id);
        });
        const duration = next.duration || (t.segments.at(-1)?.end ?? 0);
        await db.putEntry({ ...next, status: "ready", duration, text: t.text, segments: t.segments, error: undefined });
      } catch (err) {
        await db.putEntry({ ...next, status: "failed", error: err instanceof Error ? err.message : String(err) });
      }
      progress.delete(next.id);
      render();
    }
  } finally {
    working = false;
  }
}

function updateProgress(id: string) {
  const el = document.querySelector(`[data-progress="${id}"]`);
  if (el) el.textContent = progress.get(id) ?? "";
  const live = $("#live-status");
  if (live && progress.has(id)) live.textContent = progress.get(id) ?? "";
}

async function saveRecording(blob: Blob, duration: number, createdAt: number) {
  const id = db.newId();
  await db.putAudio(id, blob);
  await db.putEntry({ id, createdAt, kind: "audio", duration, mime: blob.type, status: "queued", text: "", segments: [] });
  void work();
  return id;
}

// ---------- views ----------

function header() {
  return h(
    "header.top",
    {},
    h("h1", {}, "heard"),
    h("button.icon", { "aria-label": "Settings", onclick: () => go("settings") }, gear()),
  );
}

function nav() {
  const tab = (id: typeof view, label: string) =>
    h(`button.tab${view === id ? ".on" : ""}`, { onclick: () => go(id), "aria-current": view === id ? "page" : null }, label);
  return h("nav.tabs", {}, tab("record", "Record"), tab("ask", "Ask"), tab("timeline", "Timeline"));
}

let timer = 0;

function recordView() {
  const status = h("p.status#live-status", {}, recorder.recording ? "Listening" : "Tap to start talking");
  const clock = h("p.clock", {}, formatClock(recorder.elapsed));
  const btn = h(
    `button.rec${recorder.recording ? ".on" : ""}`,
    {
      "aria-label": recorder.recording ? "Stop recording" : "Start recording",
      onclick: async () => {
        if (!recorder.recording) {
          try {
            await recorder.start();
          } catch {
            return toast("Microphone access was refused.");
          }
          timer = window.setInterval(() => {
            const c = document.querySelector(".clock");
            if (c) c.textContent = formatClock(recorder.elapsed);
          }, 250);
          render();
        } else {
          clearInterval(timer);
          const startedAt = Date.now() - recorder.elapsed * 1000;
          const { blob, duration } = await recorder.stop();
          await saveRecording(blob, duration, startedAt);
          toast("Saved. It will be ready to ask about in a moment.");
          render();
        }
      },
    },
    h("span.dot", {}),
  );

  const note = h("textarea", { placeholder: "Or type a note", rows: 3, "aria-label": "Note" }) as HTMLTextAreaElement;
  const file = h("input", { type: "file", accept: "audio/*", hidden: true }) as HTMLInputElement;
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    await saveRecording(f, 0, f.lastModified || Date.now());
    toast(`Added ${f.name}.`);
    render();
  });

  return h(
    "section.record",
    {},
    btn,
    clock,
    status,
    h(
      "div.note",
      {},
      note,
      h(
        "div.row",
        {},
        h("button.ghost", { onclick: () => file.click() }, "Import audio"),
        h(
          "button.ghost",
          {
            onclick: async () => {
              const text = note.value.trim();
              if (!text) return;
              const segments = [{ start: 0, end: 0, text }];
              await db.putEntry({ id: db.newId(), createdAt: Date.now(), kind: "text", duration: 0, mime: "", status: "ready", text, segments });
              note.value = "";
              toast("Note saved.");
            },
          },
          "Save note",
        ),
      ),
      file,
    ),
  );
}

let lastQuestion = "";
let lastResult: HTMLElement | null = null;

function askView() {
  const input = h("input.q", { type: "search", placeholder: "What did I say about…", value: lastQuestion, enterkeyhint: "search", "aria-label": "Question" }) as HTMLInputElement;
  const out = lastResult ?? h("div.result", {}, h("p.hint", {}, examples()));
  const run = async () => {
    const q = input.value.trim();
    if (!q) return;
    lastQuestion = q;
    const entries = await db.allEntries();
    const hits = search(q, entries);
    out.replaceChildren(h("p.hint", {}, settings.answerer === "off" ? "" : "Thinking…"));
    if (settings.answerer === "off") {
      out.replaceChildren(moments(hits));
    } else {
      try {
        const a = await answer(q, hits, settings);
        out.replaceChildren(answerCard(a.sentences, a.hits));
      } catch (err) {
        out.replaceChildren(h("p.error", {}, err instanceof Error ? err.message : String(err)), moments(hits));
      }
    }
    lastResult = out;
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && run());
  return h("section.ask", {}, h("div.askbar", {}, input, h("button.primary", { onclick: run }, "Ask")), out);
}

function examples() {
  return "Try “what did I promise Marc”, “ideas from last week” or “what did I do yesterday”.";
}

function moments(hits: Hit[]) {
  if (!hits.length) return h("p.hint", {}, "Nothing in your recordings matches that yet.");
  return h("div", {}, h("p.label", {}, "Moments that match"), h("ol.sources", {}, ...hits.map((hit, i) => source(hit, i + 1))));
}

function source(hit: Hit, n: number) {
  return h(
    "li.source",
    { id: `src-${n}` },
    h("span.n", {}, String(n)),
    h(
      "div",
      {},
      h("p.when", {}, `${describeTime(hit.createdAt)}${hit.start ? ` · at ${formatClock(hit.start)}` : ""}`),
      h("p.quote", {}, `“${hit.text}”`),
    ),
    h("button.play", { "aria-label": "Play this moment", onclick: () => play(hit.entryId, hit.start) }, playIcon()),
  );
}

function answerCard(sentences: { text: string; cites: number[]; ok: boolean; problem?: string }[], hits: Hit[]) {
  const body = h("p.answer", {});
  for (const s of sentences) {
    const clean = s.text.replace(/\s*\[[\d,\s-]+\]/g, "").trim();
    const span = h(`span${s.ok ? "" : ".unsure"}`, s.ok ? {} : { title: s.problem ?? "" }, clean);
    body.append(span);
    for (const n of s.cites) {
      body.append(
        h("button.cite", { "aria-label": `Play source ${n}`, onclick: () => hits[n - 1] && play(hits[n - 1].entryId, hits[n - 1].start) }, String(n)),
      );
    }
    body.append(" ");
  }
  const unsure = sentences.filter((s) => !s.ok);
  return h(
    "div",
    {},
    body,
    unsure.length
      ? h("p.warn", {}, `${unsure.length === 1 ? "One part" : `${unsure.length} parts`} of this answer could not be matched to what you said: ${unsure.map((s) => s.problem).join("; ")}.`)
      : h("p.ok", {}, "Every part of this answer is linked to a recording."),
    hits.length ? h("p.label", {}, "Sources") : null,
    hits.length ? h("ol.sources", {}, ...hits.map((hit, i) => source(hit, i + 1))) : null,
  );
}

async function timelineView() {
  const entries = await db.allEntries();
  if (!entries.length) return h("section.timeline", {}, h("p.hint", {}, "Nothing yet. Record your first thought."));
  const days = new Map<string, Entry[]>();
  for (const e of entries) {
    const key = new Date(e.createdAt).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    days.set(key, [...(days.get(key) ?? []), e]);
  }
  const section = h("section.timeline", {});
  for (const [day, list] of days) {
    section.append(h("h2.day", {}, day));
    for (const e of list) section.append(entryCard(e));
  }
  return section;
}

function entryCard(e: Entry) {
  const time = new Date(e.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const meta = h("p.when", {}, `${time}${e.duration ? ` · ${formatClock(e.duration)}` : ""}${e.kind === "text" ? " · typed" : ""}`);
  let body: HTMLElement;
  if (e.status === "ready") {
    body = h("p.transcript", {});
    if (e.kind === "audio" && e.segments.length) {
      for (const s of e.segments) body.append(h("span.seg", { onclick: () => play(e.id, s.start), title: formatClock(s.start) }, `${s.text} `));
    } else body.append(e.text || "(no speech found)");
  } else if (e.status === "failed") {
    body = h("p.error", {}, e.error ?? "Transcription failed.", " ", h("button.link", { onclick: async () => { await db.putEntry({ ...e, status: "queued" }); void work(); render(); } }, "Try again"));
  } else {
    body = h("p.hint", { "data-progress": e.id }, progress.get(e.id) ?? "Waiting to transcribe");
  }
  return h(
    "article.entry",
    {},
    h(
      "div.row",
      {},
      meta,
      h(
        "div.actions",
        {},
        e.kind === "audio" ? h("button.play", { "aria-label": "Play", onclick: () => play(e.id) }, playIcon()) : null,
        h(
          "button.icon.del",
          {
            "aria-label": "Delete",
            onclick: async () => {
              if (!confirm("Delete this entry and its audio?")) return;
              await db.deleteEntry(e.id);
              render();
            },
          },
          "×",
        ),
      ),
    ),
    body,
  );
}

function settingsView() {
  const s = { ...settings };
  const field = (label: string, key: keyof Settings, type = "text", hint = "") =>
    h(
      "label.field",
      {},
      h("span", {}, label),
      h("input", {
        type,
        value: String(s[key] ?? ""),
        autocomplete: "off",
        spellcheck: "false",
        oninput: (ev: Event) => ((s as Record<string, unknown>)[key] = (ev.target as HTMLInputElement).value.trim()),
      }),
      hint ? h("small", {}, hint) : null,
    );
  const choice = <K extends keyof Settings>(key: K, options: [Settings[K], string, string][]) =>
    h(
      "div.choices",
      {},
      ...options.map(([value, label, hint]) =>
        h(
          "label.choice",
          {},
          h("input", { type: "radio", name: key, checked: s[key] === value, onchange: () => ((s as Settings)[key] = value) }),
          h("span", {}, h("b", {}, label), h("small", {}, hint)),
        ),
      ),
    );
  const select = (key: keyof Settings, options: [string, string][]) =>
    h(
      "select",
      { onchange: (ev: Event) => ((s as Record<string, unknown>)[key] = (ev.target as HTMLSelectElement).value) },
      ...options.map(([v, l]) => h("option", { value: v, selected: s[key] === v }, l)),
    );

  const importer = h("input", { type: "file", accept: "application/json", hidden: true }) as HTMLInputElement;
  importer.addEventListener("change", async () => {
    const f = importer.files?.[0];
    if (!f) return;
    try {
      let raw = await f.text();
      const parsed = JSON.parse(raw) as Partial<EncryptedBackup>;
      if (parsed && parsed.v === 1 && parsed.alg === "AES-256-GCM") {
        const pass = window.prompt("Enter passphrase to decrypt backup:");
        if (!pass) return;
        raw = await decryptBackup(parsed as EncryptedBackup, pass);
      }
      toast(`Imported ${await db.importAll(raw)} entries.`);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    }
  });

  return h(
    "section.settings",
    {},
    h("h2", {}, "Transcription"),
    choice("transcriber", [
      ["device", "On this phone", "Free and private. Downloads a speech model once (about 80 MB)."],
      ["api", "My API key", "Faster on older phones. Audio goes to the service you set below."],
    ]),
    h(
      "div.grid",
      {},
      h("label.field", {}, h("span", {}, "Model on the phone"), select("deviceModel", [
        ["onnx-community/whisper-tiny", "Tiny (fastest)"],
        ["onnx-community/whisper-base", "Base (balanced)"],
        ["onnx-community/whisper-small", "Small (most accurate, slow)"],
      ])),
      h("label.field", {}, h("span", {}, "Language"), select("language", [
        ["", "Detect"], ["en", "English"], ["es", "Spanish"], ["ca", "Catalan"], ["hi", "Hindi"], ["mr", "Marathi"], ["fr", "French"], ["de", "German"],
      ])),
    ),
    field("Transcription API base URL", "sttBaseUrl", "url", "OpenAI or any service with the same API, such as Groq"),
    field("Transcription API key", "sttKey", "password"),
    field("Transcription model", "sttModel"),
    h("h2", {}, "Answers"),
    choice("answerer", [
      ["off", "Search only", "Shows the moments that match. Nothing leaves the phone."],
      ["openai", "OpenAI compatible", "Writes an answer from the matching moments with your key."],
      ["anthropic", "Claude", "Writes an answer from the matching moments with your Anthropic key."],
    ]),
    field("API base URL", "llmBaseUrl", "url"),
    field("API key", "llmKey", "password"),
    field("Model", "llmModel"),
    field("Anthropic API key", "anthropicKey", "password"),
    field("Claude model", "anthropicModel"),
    h(
      "div.row",
      {},
      h("button.primary", { onclick: () => { settings = s; saveSettings(s); toast("Settings saved."); go("record"); } }, "Save"),
      h("button.ghost", { onclick: () => { settings = { ...DEFAULTS }; saveSettings(settings); render(); } }, "Reset"),
    ),
    h("h2", {}, "Your data"),
    h("p.hint", {}, "Recordings and transcripts are stored only in this browser on this phone. Export them now and then: clearing the browser's data deletes them."),
    h(
      "div.row",
      {},
      h(
        "button.ghost",
        {
          onclick: async () => {
            const blob = new Blob([await db.exportAll()], { type: "application/json" });
            const a = h("a", { href: URL.createObjectURL(blob), download: `heard-${new Date().toISOString().slice(0, 10)}.json` });
            a.click();
          },
        },
        "Export everything",
      ),
      h(
        "button.ghost",
        {
          onclick: async () => {
            const md = entriesToMarkdown(await db.allEntries());
            const blob = new Blob([md], { type: "text/markdown" });
            const a = h("a", { href: URL.createObjectURL(blob), download: `heard-${new Date().toISOString().slice(0, 10)}.md` });
            a.click();
          },
        },
        "Export Markdown",
      ),
      h(
        "button.ghost",
        {
          onclick: async () => {
            const pass = window.prompt("Passphrase for encrypted backup:");
            if (!pass) return;
            const bundle = await encryptBackup(await db.exportAll(), pass);
            const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
            const a = h("a", { href: URL.createObjectURL(blob), download: `heard-${new Date().toISOString().slice(0, 10)}.heard.json` });
            a.click();
          },
        },
        "Export Encrypted",
      ),
      h("button.ghost", { onclick: () => importer.click() }, "Import"),
      importer,
    ),
    h("p.hint.small", {}, "heard is open source: github.com/brijeshd16/heard"),
  );
}

// ---------- shell ----------

function go(v: typeof view) {
  view = v;
  if (v !== "ask") lastResult = null;
  render();
}

async function render() {
  const main = h("main", {});
  if (view === "record") main.append(recordView());
  else if (view === "ask") main.append(askView());
  else if (view === "timeline") main.append(await timelineView());
  else main.append(settingsView());
  $("#app").replaceChildren(header(), main, nav());
  if (view === "ask") (document.querySelector(".q") as HTMLInputElement | null)?.focus();
}

let toastTimer = 0;
function toast(msg: string) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("show"), 3200);
}

function gear() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.innerHTML = '<circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>';
  return svg;
}

function playIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.innerHTML = '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>';
  return svg;
}

void navigator.storage?.persist?.();
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}
void render();
void work();
