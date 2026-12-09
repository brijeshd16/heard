export interface Segment {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  text: string;
}

export type EntryStatus = "queued" | "transcribing" | "ready" | "failed";

export interface Entry {
  id: string;
  /** Epoch milliseconds when the recording started or the note was written. */
  createdAt: number;
  kind: "audio" | "text";
  /** Seconds. Zero for typed notes. */
  duration: number;
  mime: string;
  status: EntryStatus;
  text: string;
  segments: Segment[];
  error?: string;
}

/** One passage that search found, pointing back to a moment in an entry. */
export interface Hit {
  entryId: string;
  createdAt: number;
  start: number;
  end: number;
  text: string;
  score: number;
}
