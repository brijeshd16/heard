// Reads time phrases such as "yesterday" or "last week" out of a question.

export interface Range {
  from: number;
  to: number;
  /** The words that set the range, so search can ignore them. */
  phrase: string;
}

const DAY = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function startOfWeek(t: number): number {
  const d = new Date(startOfDay(t));
  const offset = (d.getDay() + 6) % 7; // weeks start on Monday
  return d.getTime() - offset * DAY;
}

export function timeRange(question: string, now: number = Date.now()): Range | null {
  const q = question.toLowerCase();
  const today = startOfDay(now);
  let m: RegExpMatchArray | null;

  if ((m = q.match(/\btoday\b|\bthis morning\b|\btonight\b|\bthis evening\b/))) {
    return { from: today, to: today + DAY, phrase: m[0] };
  }
  if ((m = q.match(/\byesterday\b/))) {
    return { from: today - DAY, to: today, phrase: m[0] };
  }
  if ((m = q.match(/\b(?:in the )?(?:last|past) (\d+|two|three|four|five|six|seven) days\b/))) {
    const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
    const n = Number(m[1]) || words[m[1]];
    return { from: today - (n - 1) * DAY, to: today + DAY, phrase: m[0] };
  }
  if ((m = q.match(/\bthis week\b/))) {
    return { from: startOfWeek(now), to: today + DAY, phrase: m[0] };
  }
  if ((m = q.match(/\blast week\b/))) {
    const start = startOfWeek(now) - 7 * DAY;
    return { from: start, to: start + 7 * DAY, phrase: m[0] };
  }
  if ((m = q.match(/\bthis month\b/))) {
    const d = new Date(today);
    d.setDate(1);
    return { from: d.getTime(), to: today + DAY, phrase: m[0] };
  }
  if ((m = q.match(/\blast month\b/))) {
    const d = new Date(today);
    const to = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const from = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
    return { from, to, phrase: m[0] };
  }
  if ((m = q.match(new RegExp(`\\b(?:on |last )?(${WEEKDAYS.join("|")})\\b`)))) {
    const want = WEEKDAYS.indexOf(m[1]);
    const back = (new Date(today).getDay() - want + 7) % 7 || (m[0].startsWith("last") ? 7 : 0);
    const from = today - back * DAY;
    return { from, to: from + DAY, phrase: m[0] };
  }
  // "may" is a common verb, so a month needs "in", "during" or "last" in front of it.
  if ((m = q.match(new RegExp(`\\b(?:in|during|last) (${MONTHS.join("|")})\\b`)))) {
    const month = MONTHS.indexOf(m[1]);
    const d = new Date(today);
    const year = month > d.getMonth() ? d.getFullYear() - 1 : d.getFullYear();
    return {
      from: new Date(year, month, 1).getTime(),
      to: new Date(year, month + 1, 1).getTime(),
      phrase: m[0],
    };
  }
  return null;
}
