import { describe, expect, it } from "vite-plus/test";
import { speakableText } from "./speakableText.ts";

describe("speakableText", () => {
  it("drops fenced, nested-fence and indented code, keeping the prose around it", () => {
    const reply = [
      "Here is the fix:",
      "",
      "````md",
      "```ts",
      "const a = 1;",
      "```",
      "````",
      "",
      "    npm run build",
      "",
      "That should do it.",
    ].join("\n");
    expect(speakableText(reply, 1500)).toBe("Here is the fix: That should do it.");
  });

  it("reads Markdown structure as sentences", () => {
    const reply = [
      "## Summary",
      "- **Fixed** the [login bug](https://example.com/pr/1)",
      "- Ran `vp test`",
      "| a | b |",
      "|---|---|",
      "> See https://example.com/docs for more",
      "---",
      "![diagram](x.png)",
    ].join("\n");
    expect(speakableText(reply, 1500)).toBe(
      "Summary. Fixed the login bug. Ran vp test. See a link for more.",
    );
  });

  it("replaces long inline code with a pronoun instead of spelling a path", () => {
    expect(speakableText("Edit `apps/server/src/speech/speakableText.ts` now.", 1500)).toBe(
      "Edit that now.",
    );
  });

  it("truncates long replies at a sentence boundary", () => {
    const reply = Array.from({ length: 50 }, (_, index) => `Sentence number ${index}.`).join(" ");
    const spoken = speakableText(reply, 100);
    expect(spoken.length).toBeLessThanOrEqual(100);
    expect(spoken.endsWith(".")).toBe(true);
  });

  it("is empty for a reply that is only code", () => {
    expect(speakableText("```\nls\n```", 1500)).toBe("");
  });
});
