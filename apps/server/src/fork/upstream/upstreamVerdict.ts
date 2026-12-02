export interface UpstreamState {
  /** The upstream ref's head after the fetch. */
  readonly upstreamSha: string;
  /** Whether the base ref already contains that head. */
  readonly inBase: boolean;
  /** The upstream head the task last started a run for, if any. */
  readonly lastFiredSha: string | null;
}

export interface UpstreamVerdict {
  readonly go: boolean;
  readonly reason: string;
}

/**
 * Run once per upstream head the base lacks. A run that ends without merging leaves upstream ahead,
 * and firing again on the same head would only repeat it; the next upstream commit retries.
 */
export function upstreamVerdict(state: UpstreamState): UpstreamVerdict {
  const head = state.upstreamSha.slice(0, 12);
  if (state.inBase) return { go: false, reason: `base already contains upstream ${head}` };
  if (state.lastFiredSha === state.upstreamSha) {
    return { go: false, reason: `already ran for upstream ${head}; waiting for a new commit` };
  }
  return { go: true, reason: `upstream ${head} has commits the base lacks` };
}

/**
 * `upstream/main` → the remote, the refspec that fetches only that branch (a remote can carry tens
 * of thousands of pull request branches, and fetching them all outruns the check), and the full
 * ref. Null when it names no remote.
 */
export function parseRemoteRef(
  ref: string,
): { remote: string; refspec: string; ref: string } | null {
  const slash = ref.indexOf("/");
  if (slash <= 0 || slash === ref.length - 1) return null;
  const remote = ref.slice(0, slash);
  const branch = ref.slice(slash + 1);
  return {
    remote,
    refspec: `+refs/heads/${branch}:refs/remotes/${ref}`,
    ref: `refs/remotes/${ref}`,
  };
}
