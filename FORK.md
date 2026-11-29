# FORK.md

This is `cramt/t3code`, a personal, **unofficial** fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code). It is not affiliated with or endorsed by T3 Tools, Inc. (see [TRADEMARK.md](TRADEMARK.md)).

Read this before you sync upstream, commit, or change anything listed in the [Ledger](#ledger). Upstream's [AGENTS.md](AGENTS.md) still applies to everything else; where the two disagree, this file wins.

## Rules

- **Nothing goes upstream.** Never open PRs, issues, or comments against `pingdotgg/t3code`.
- **Work lands on `main`.** When checks are green, commit and push `main` to `origin` (`cramt/t3code`). No feature branches or PRs unless asked. This replaces upstream's [Pull requests](AGENTS.md#pull-requests) section.
- **Toolchain comes from the flake.** Run everything through `nix develop` (or direnv). Use `nix develop .#android` for Android builds. Don't run upstream's `curl … | bash` vp installer. `vp` comes from `node_modules/.bin`. The flake's pnpm runs as JS rather than `@pnpm/exe`, so an install drops `@pnpm/exe` from `pnpm-lock.yaml`. Don't commit that hunk (`git checkout pnpm-lock.yaml` when it's the only change).
- **Keep the delta small and at the edges.** Put fork logic in new files where you can, and keep edits to upstream files to small hooks. Every upstream sync pays for every line touched in a hot file.
- **The ledger is exact.** Every file that differs from upstream is listed under its feature, and nothing else is. `vp run fork:check` enforces this. Run it before every push.
- **Describe intent, not diffs.** Each feature's description says what it does and why, so an agent can rebuild it if upstream rewrites the code underneath.

## Syncing upstream

1. `git fetch upstream && git merge upstream/main`. Use a merge, never a rebase or squash, so the next sync doesn't replay old conflicts.
2. Resolve each conflict using the feature description below. Upstream wins on everything the fork doesn't own. If upstream now ships a fork feature, drop the fork's version and remove it from the ledger.
3. After `vp i`, run `vp run check:changed` and `vp run fork:check`, plus the feature checks listed below.
4. If a flake pin drifted (Node in `package.json` `engines`, or the Android SDK in React Native's `gradle/libs.versions.toml`), bump `flake.nix` in the same merge.
5. Push `main`.

## Features

### Fork scaffolding

The nix dev shells, this file, the one-line pointer at the top of `AGENTS.md`, and the ledger check.

## Ledger

Every path that differs from `upstream/main`, grouped by feature.

### Fork scaffolding

- `FORK.md`
- `AGENTS.md`: the pointer line under the title
- `.envrc`
- `.gitignore`: ignores `.direnv/` and `result`, un-ignores `.envrc`
- `flake.nix`
- `flake.lock`
- `scripts/fork/check.ts`
- `package.json`: the `fork:check` script
