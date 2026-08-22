/**
 * Maximum length of a rendered author name. Names ride in front of every
 * outgoing prompt, so a pasted essay would quietly eat the model's attention
 * (and the thread's context) on every turn.
 */
export const MAX_AUTHOR_NAME_LENGTH = 32;

export function normalizeAuthorName(name: string | null | undefined): string {
  // Newlines would let a name forge its own prompt line, and the prefix is
  // rendered inline, so collapse all whitespace rather than trimming the ends.
  return (name ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_AUTHOR_NAME_LENGTH);
}

export function authorNamePrefix(name: string): string {
  return `[${name}] `;
}

/**
 * Prefixes an outgoing prompt with the sender's name, so an agent in a thread
 * two people share can tell their messages apart.
 *
 * The agent CLIs underneath have no concept of a message author — they take a
 * string — so the name has to travel inside the prompt text itself. An empty
 * name is solo use and passes the text through untouched.
 */
export function applyAuthorNamePrefix(text: string, name: string | null | undefined): string {
  const trimmedText = text.trim();
  const normalizedName = normalizeAuthorName(name);
  if (!trimmedText || !normalizedName) {
    return trimmedText;
  }
  const prefix = authorNamePrefix(normalizedName);
  // Re-sends and retries run already-formatted text back through here.
  if (trimmedText.startsWith(prefix)) {
    return trimmedText;
  }
  return `${prefix}${trimmedText}`;
}
