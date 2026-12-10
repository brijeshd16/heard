import { describe, expect, it } from "vitest";
import { decryptBackup, encryptBackup } from "../src/crypto";
import { entriesToMarkdown } from "../src/export";

describe("encrypted backup", () => {
  it("round-trips plaintext with matching passphrase and rejects wrong passphrase", async () => {
    const payload = JSON.stringify({ entries: [{ id: "1", text: "promised Marc the deck" }] });
    const enc = await encryptBackup(payload, "correct-horse-battery");
    expect(enc.alg).toBe("AES-256-GCM");
    const dec = await decryptBackup(enc, "correct-horse-battery");
    expect(dec).toBe(payload);
    await expect(decryptBackup(enc, "wrong-pass")).rejects.toThrow();
  });
});

describe("markdown export", () => {
  it("formats entries cleanly", () => {
    const md = entriesToMarkdown([
      {
        id: "1",
        createdAt: 1700000000000,
        kind: "audio",
        duration: 12,
        mime: "audio/webm",
        status: "ready",
        text: "Met with QA on Tuesday",
        segments: [],
      },
    ]);
    expect(md).toContain("# heard voice memories");
    expect(md).toContain("Met with QA on Tuesday");
  });
});
