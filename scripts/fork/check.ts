// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot check; synchronous Node APIs keep it small.
// Fails when a file differs from upstream but FORK.md's ledger doesn't list it,
// or when the ledger lists a file that no longer differs. The ledger is what
// an agent reads to resolve upstream merge conflicts, so it must stay exact.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

const UPSTREAM_REF = process.env.FORK_UPSTREAM_REF ?? "upstream/main";
const LEDGER_HEADING = "## Ledger";

const git = (...args: string[]) =>
  NodeChildProcess.execFileSync("git", args, { encoding: "utf8" }).trim();

const base = git("merge-base", "HEAD", UPSTREAM_REF);
const changed = new Set(git("diff", "--name-only", base, "HEAD").split("\n").filter(Boolean));

const forkMd = NodeFS.readFileSync("FORK.md", "utf8");
const ledgerStart = forkMd.indexOf(LEDGER_HEADING);
if (ledgerStart === -1) throw new Error(`FORK.md has no "${LEDGER_HEADING}" section`);
const ledgerEnd = forkMd.indexOf("\n## ", ledgerStart + LEDGER_HEADING.length);
const ledger = forkMd.slice(ledgerStart, ledgerEnd === -1 ? undefined : ledgerEnd);
const listed = new Set([...ledger.matchAll(/^\s*-\s+`([^`]+)`/gm)].map((match) => match[1]!));

// An entry ending in "/" covers every file under it, for generated files like i18n catalogs.
const covers = (entry: string, path: string) =>
  entry.endsWith("/") ? path.startsWith(entry) : entry === path;
const unlisted = [...changed].filter((path) => ![...listed].some((entry) => covers(entry, path)));
const stale = [...listed].filter((entry) => ![...changed].some((path) => covers(entry, path)));
unlisted.sort();
stale.sort();

if (unlisted.length === 0 && stale.length === 0) {
  console.log(
    `fork:check ok — ${changed.size} files differ from ${UPSTREAM_REF}, all in the ledger`,
  );
  process.exit(0);
}
for (const path of unlisted) console.error(`not in FORK.md ledger: ${path}`);
for (const path of stale) console.error(`in FORK.md ledger but identical to upstream: ${path}`);
process.exit(1);
