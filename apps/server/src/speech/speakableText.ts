/**
 * Cloud TTS free tiers allow a handful of requests a minute, and a long reply is minutes of
 * audio nobody waits for, so one reply becomes one request of at most this many characters.
 */
const SPOKEN_REPLY_MAX_CHARS = 1500;

const FENCE = /^\s*(`{3,}|~{3,})/;

/** Prose worth hearing from an assistant's Markdown: code, tables, images and URLs go. */
export function speakableText(markdown: string, maxChars = SPOKEN_REPLY_MAX_CHARS): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const opener = FENCE.exec(raw)?.[1];
    if (fence !== null) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length) fence = null;
      continue;
    }
    if (opener) {
      fence = opener;
      continue;
    }
    const trimmed = raw.trim();
    if (trimmed.startsWith("|") || /^([-*_])(\s*\1){2,}$/.test(trimmed)) continue;
    // An indented block under prose is code, not a sentence.
    if (/^( {4}|\t)/.test(raw) && !/^\s*([-*+]|\d+[.)])\s/.test(raw)) continue;
    const line = inline(
      trimmed
        .replace(/^#{1,6}\s+/, "")
        .replace(/^(>\s?)+/, "")
        .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, ""),
    );
    if (!line) continue;
    // Headings and list items have no closing punctuation and would run into the next line.
    lines.push(/[.!?:;…]$/.test(line) ? line : `${line}.`);
  }
  return truncate(
    lines
      .join(" ")
      .replace(/\s{2,}/g, " ")
      .trim(),
    maxChars,
  );
}

function inline(line: string) {
  return (
    line
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<https?:\/\/[^>]+>/g, "a link")
      .replace(/https?:\/\/\S+/g, "a link")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      // A short span reads as a word ("useState"); a long one is a command or a path.
      .replace(/`+([^`]+)`+/g, (_, code: string) => (code.length <= 32 ? code : "that"))
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/(?<![\p{L}\p{N}])([*_])(.+?)\1(?![\p{L}\p{N}])/gu, "$2")
      .replace(/~~(.+?)~~/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim()
  );
}

function truncate(text: string, maxChars: number) {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const sentenceEnd = Math.max(...[". ", "! ", "? "].map((end) => slice.lastIndexOf(end)));
  if (sentenceEnd > maxChars / 2) return slice.slice(0, sentenceEnd + 1);
  const space = slice.lastIndexOf(" ");
  return `${slice.slice(0, space > 0 ? space : maxChars)}…`;
}
