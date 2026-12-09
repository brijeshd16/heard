// Checks a model's answer against the passages it cites, sentence by sentence.
// A sentence passes when it cites at least one passage and every number in it
// appears in what it cites. The same idea as github.com/brijeshd16/figcheck.

export interface CheckedSentence {
  text: string;
  cites: number[];
  ok: boolean;
  /** Why the sentence failed: no citation, or the figures that were not found. */
  problem?: string;
}

const MARKER = /\[(\d+(?:\s*[,-]\s*\d+)*)\]/g;
const NUMBER = /(?<![\p{L}\d.])(?<![A-Za-z]-)\d{1,3}(?:,\d{3})+(?:\.\d+)?(?!\d)|(?<![\p{L}\d.])(?<![A-Za-z]-)\d+(?:\.\d+)?(?![\d\p{L}])/gu;

export function parseMarker(body: string): number[] {
  const out: number[] = [];
  for (const part of body.split(",")) {
    const [a, b] = part.split("-").map((x) => Number(x.trim()));
    if (b && b >= a && b - a < 50) for (let i = a; i <= b; i++) out.push(i);
    else out.push(a);
  }
  return out;
}

export function numbersIn(text: string): string[] {
  return figuresIn(text).map((f) => f.value);
}

/** Numbers as written and with thousands separators removed, for comparing. */
function figuresIn(text: string): { raw: string; value: string }[] {
  return [...text.replace(/\[[\d,\s-]+\]/g, " ").matchAll(NUMBER)].map((m) => ({ raw: m[0], value: m[0].replace(/,/g, "") }));
}

export function splitSentences(answer: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < answer.length; i++) {
    const ch = answer[i];
    const next = answer[i + 1] ?? "";
    const ends = ch === "\n" || (/[.!?]/.test(ch) && (next === "" || /[\s[]/.test(next)));
    if (!ends || isAbbreviation(answer.slice(from, i + 1))) continue;
    let j = i + 1;
    // markers written after the full stop belong to this sentence
    for (let m = answer.slice(j).match(/^\s*\[[\d,\s-]+\]/); m; m = answer.slice(j).match(/^\s*\[[\d,\s-]+\]/)) {
      j += m[0].length;
    }
    out.push(answer.slice(from, j).trim());
    from = j;
    i = j - 1;
  }
  out.push(answer.slice(from).trim());
  return out.filter(Boolean);
}

function isAbbreviation(text: string): boolean {
  return /\b(?:e\.g|i\.e|vs|approx|dr|mr|mrs|ms|st)\.$/i.test(text);
}

/** Sentences that only frame the answer and claim nothing need no citation. */
function isFraming(s: string): boolean {
  return /^(i (couldn't|could not|can't|cannot|didn't|did not) find|there (is|are) no|nothing in your|i don't have|no recordings?)/i.test(s);
}

export function checkAnswer(answer: string, passages: string[]): CheckedSentence[] {
  return splitSentences(answer).map((text) => {
    const cites = [...text.matchAll(MARKER)].flatMap((m) => parseMarker(m[1]));
    const valid = cites.filter((n) => n >= 1 && n <= passages.length);
    const figures = figuresIn(text);

    if (!cites.length) {
      if (isFraming(text) || (!figures.length && text.length < 40)) return { text, cites, ok: true };
      return { text, cites, ok: false, problem: "not linked to a recording" };
    }
    if (valid.length < cites.length) {
      return { text, cites: valid, ok: false, problem: "cites a recording that wasn't found" };
    }
    const cited = valid.map((n) => numbersIn(passages[n - 1]));
    const missing = figures.filter((f) => !cited.some((nums) => nums.includes(f.value)));
    if (missing.length) {
      return { text, cites: valid, ok: false, problem: `${missing.map((f) => f.raw).join(", ")} is not in what you said` };
    }
    return { text, cites: valid, ok: true };
  });
}
