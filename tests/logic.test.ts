import { describe, expect, it } from "vitest";
import { checkAnswer, numbersIn, parseMarker, splitSentences } from "../src/receipts";
import { search, tokens } from "../src/search";
import type { Entry } from "../src/types";
import { timeRange } from "../src/when";

// Tuesday 9 December 2026, 10:00 local time
const NOW = new Date(2026, 11, 9, 10, 0).getTime();
const DAY = 86_400_000;

function entry(id: string, daysAgo: number, segments: [number, string][]): Entry {
  return {
    id,
    createdAt: NOW - daysAgo * DAY,
    kind: "audio",
    duration: 60,
    mime: "audio/webm",
    status: "ready",
    text: segments.map((s) => s[1]).join(" "),
    segments: segments.map(([start, text], i) => ({ start, end: segments[i + 1]?.[0] ?? start + 5, text })),
  };
}

const ENTRIES = [
  entry("a", 0, [[0, "Call with Marc about the pilot."], [6, "He wants the pricing deck by Friday."], [12, "Budget is 40,000 euros."]]),
  entry("b", 1, [[0, "Dentist appointment moved to the 14th at 9:30."]]),
  entry("c", 8, [[0, "Idea: a voice memory app that shows receipts for every answer."]]),
  entry("d", 30, [[0, "Marc mentioned his daughter starts school in September."]]),
];

describe("timeRange", () => {
  it("reads common phrases", () => {
    expect(timeRange("what did I do yesterday?", NOW)?.from).toBe(new Date(2026, 11, 8).getTime());
    const lastWeek = timeRange("ideas from last week", NOW)!;
    expect(new Date(lastWeek.from).getDate()).toBe(30); // Monday 30 November
    expect(new Date(lastWeek.to).getDate()).toBe(7);
    expect(timeRange("anything on monday", NOW)?.from).toBe(new Date(2026, 11, 7).getTime());
    expect(timeRange("in the last 3 days", NOW)?.from).toBe(new Date(2026, 11, 7).getTime());
  });

  it("does not treat the verb may as a month", () => {
    expect(timeRange("what may I have promised", NOW)).toBeNull();
    expect(timeRange("what did I say in may", NOW)?.from).toBe(new Date(2026, 4, 1).getTime());
  });

  it("puts a later month in last year", () => {
    expect(new Date(timeRange("plans during december", NOW)!.from).getFullYear()).toBe(2026);
    expect(timeRange("last december", NOW)).not.toBeNull();
  });
});

describe("search", () => {
  it("stems and drops filler words", () => {
    expect(tokens("What did I say about the meetings?")).toEqual(["meeting"]);
  });

  it("finds the passage and its moment", () => {
    const hits = search("pricing deck", ENTRIES, { now: NOW });
    expect(hits[0].entryId).toBe("a");
    expect(hits[0].start).toBe(6);
    expect(hits[0].text).toContain("Budget is 40,000 euros");
  });

  it("filters by time when the question names one", () => {
    expect(search("what did Marc say last month", ENTRIES, { now: NOW }).map((h) => h.entryId)).toEqual(["d"]);
    expect(search("what did Marc say this week", ENTRIES, { now: NOW }).map((h) => h.entryId)).toEqual(["a"]);
  });

  it("does not return neighbouring segments of the same entry twice", () => {
    const hits = search("pricing deck budget euros", ENTRIES, { now: NOW });
    const fromA = hits.filter((h) => h.entryId === "a");
    expect(fromA).toHaveLength(1);
  });

  it("lists a day in order when only a time is asked", () => {
    const hits = search("what did I do yesterday", ENTRIES, { now: NOW });
    expect(hits.map((h) => h.entryId)).toEqual(["b"]);
  });

  it("skips entries that are not transcribed yet", () => {
    const pending = { ...entry("p", 0, [[0, "pricing secret"]]), status: "queued" as const };
    expect(search("pricing secret", [pending], { now: NOW })).toEqual([]);
  });
});

describe("receipts", () => {
  const passages = [
    "He wants the pricing deck by Friday. Budget is 40,000 euros.",
    "Dentist appointment moved to the 14th at 9:30.",
  ];

  it("parses markers", () => {
    expect(parseMarker("1, 3-4")).toEqual([1, 3, 4]);
  });

  it("finds numbers but not names", () => {
    expect(numbersIn("Budget is 40,000 euros on the 14th, see PD-1 [2]")).toEqual(["40000"]);
  });

  it("splits after abbreviations only when the sentence really ends", () => {
    expect(splitSentences("Meet Dr. Rao at 9 [1]. Then lunch, e.g. tapas [2].")).toEqual([
      "Meet Dr. Rao at 9 [1].",
      "Then lunch, e.g. tapas [2].",
    ]);
  });

  it("keeps decimals and markers inside their sentence", () => {
    expect(splitSentences("Version 2.5 ships Friday [1]. Next one [2].")).toEqual([
      "Version 2.5 ships Friday [1].",
      "Next one [2].",
    ]);
  });

  it("passes a supported answer", () => {
    const out = checkAnswer("Marc wants the pricing deck by Friday [1]. The budget is 40,000 euros [1].", passages);
    expect(out.every((s) => s.ok)).toBe(true);
  });

  it("flags a figure the cited passage does not contain", () => {
    const out = checkAnswer("The budget is 45,000 euros [1].", passages);
    expect(out[0].ok).toBe(false);
    expect(out[0].problem).toBe("45,000 is not in what you said");
  });

  it("flags a claim with no citation and a citation that does not exist", () => {
    const out = checkAnswer("Your dentist is on the 14th at 9:30. The deck is due Friday [7].", passages);
    expect(out.map((s) => s.ok)).toEqual([false, false]);
  });

  it("lets a plain not-found answer through", () => {
    expect(checkAnswer("I couldn't find that in your recordings.", passages)[0].ok).toBe(true);
  });
});
