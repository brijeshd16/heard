import type { Entry } from "./types";

/** Render transcribed entries as a clean Markdown document for Obsidian/Notion. */
export function entriesToMarkdown(entries: Entry[]): string {
  const lines = ["# heard voice memories", ""];
  for (const e of entries) {
    const when = new Date(e.createdAt).toISOString();
    lines.push(`## ${when}`);
    lines.push("");
    lines.push(e.text || "(not transcribed yet)");
    lines.push("");
  }
  return lines.join("\n");
}
