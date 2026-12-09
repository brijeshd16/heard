// Keyword search over transcript passages, ranked with BM25.
// Runs on the phone, needs no model and works offline.

import type { Entry, Hit } from "./types";
import { timeRange } from "./when";

const STOP = new Set(
  (
    "a an and are as at be but by did do does for from had has have how i if in is it its me my " +
    "of on or so that the then there this to was we were what when where which who why will with " +
    "you your about did said say tell remember again any can could should would"
  ).split(" "),
);

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}

// Light stemming so "meetings" finds "meeting" and "called" finds "call".
function stem(t: string): string {
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.length > 4 && t.endsWith("ing")) return t.slice(0, -3);
  if (t.length > 3 && t.endsWith("ed")) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

interface Passage {
  entry: Entry;
  /** Position of the segment in its entry. */
  idx: number;
  start: number;
  end: number;
  text: string;
  terms: string[];
}

/** Each segment becomes a passage, joined with its neighbours so a hit has some context. */
export function passages(entries: Entry[]): Passage[] {
  const out: Passage[] = [];
  for (const entry of entries) {
    if (entry.status !== "ready") continue;
    const segs = entry.segments.length ? entry.segments : [{ start: 0, end: entry.duration, text: entry.text }];
    for (let i = 0; i < segs.length; i++) {
      const window = segs.slice(Math.max(0, i - 1), i + 2);
      const text = window.map((s) => s.text.trim()).join(" ");
      out.push({ entry, idx: i, start: segs[i].start, end: segs[i].end, text, terms: tokens(segs[i].text) });
    }
  }
  return out;
}

export interface SearchOptions {
  limit?: number;
  now?: number;
}

export function search(question: string, entries: Entry[], opts: SearchOptions = {}): Hit[] {
  const limit = opts.limit ?? 8;
  const range = timeRange(question, opts.now);
  const q = range ? question.replace(new RegExp(range.phrase, "i"), " ") : question;
  const qTerms = [...new Set(tokens(q))];

  let pool = passages(entries);
  if (range) pool = pool.filter((p) => p.entry.createdAt >= range.from && p.entry.createdAt < range.to);
  if (!pool.length) return [];

  // With no words left to match ("what did I do yesterday?"), list that time in order.
  if (!qTerms.length) {
    return pool
      .sort((a, b) => a.entry.createdAt - b.entry.createdAt || a.start - b.start)
      .slice(0, limit)
      .map((p) => toHit(p, 0));
  }

  const k1 = 1.4;
  const b = 0.75;
  const avg = pool.reduce((n, p) => n + p.terms.length, 0) / pool.length || 1;
  const df = new Map<string, number>();
  for (const p of pool) for (const t of new Set(p.terms)) df.set(t, (df.get(t) ?? 0) + 1);

  const scored = pool
    .map((p) => {
      let score = 0;
      for (const t of qTerms) {
        const tf = p.terms.filter((x) => x === t).length;
        if (!tf) continue;
        const n = df.get(t) ?? 0;
        const idf = Math.log(1 + (pool.length - n + 0.5) / (n + 0.5));
        score += (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * p.terms.length) / avg));
      }
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score || y.p.entry.createdAt - x.p.entry.createdAt);

  // Neighbouring segments share their window, so keep only one of them,
  // and at most three moments from any one entry.
  const hits: Hit[] = [];
  const picked = new Map<string, number[]>();
  for (const { p, score } of scored) {
    const taken = picked.get(p.entry.id) ?? [];
    if (taken.length >= 3 || taken.some((i) => Math.abs(i - p.idx) <= 1)) continue;
    picked.set(p.entry.id, [...taken, p.idx]);
    hits.push(toHit(p, score));
    if (hits.length >= limit) break;
  }
  return hits;
}

function toHit(p: Passage, score: number): Hit {
  return { entryId: p.entry.id, createdAt: p.entry.createdAt, start: p.start, end: p.end, text: p.text, score };
}
