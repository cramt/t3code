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
2. Resolve each conflict using the feature description below. Upstream wins on everything the fork doesn't own. If upstream now ships a fork feature, drop the fork's version and remove it from the ledger. For i18n catalog conflicts (`apps/*/src/i18n/translations/`), take upstream's side and rerun `vp run --filter @t3tools/web i18n:generate` and `vp run --filter @t3tools/mobile i18n:generate`.
3. After `vp i`, run `vp run check:changed` and `vp run fork:check`, plus the feature checks listed below.
4. If a flake pin drifted, fix `flake.nix` in the same merge. Pins to check: Node in `package.json` `engines`, the Android SDK in React Native's `gradle/libs.versions.toml`, and `playwright` in `pnpm-lock.yaml`, which must equal nixpkgs' `playwright-driver.version` (bump the nixpkgs lock, or pin a matching nixpkgs).
5. Push `main`.

## Features

### Fork scaffolding

The nix dev shells, this file, the one-line pointer at the top of `AGENTS.md`, and the ledger check.

### Multiplayer: who sent what

Several people can connect their own clients (web, desktop, mobile) to one T3 server and chat in the same threads. Every client has a **Your name** setting: Settings → General → Shared chats on web and desktop, and Settings → Chat on mobile. When a name is set, each message that client sends carries it, and:

- **The agent sees it.** The provider gets `[T3 Code: "Alex" sent this message. Several people share this chat.]` before the text. Slash commands and `$skill` messages are left alone so providers still parse them.
- **People see it.** The name sits above the bubble on every client, and replaces "You" as the message's accessible heading.

There are deliberately no accounts, ownership, or permissions. The name is self-reported and nothing checks it. An empty name means today's single-user behavior.

How it works, so it can be rebuilt:

- The name travels as `context.sender.name` on the user message, next to upstream's guest-link `context.guest`. `context` already passes through every server hop: dispatch, queue, steer follow-up, history handoff, and projections. So the server only needs the schema field (`MessageSender` in `composerContext.ts`) and the note in `withMessageSenderNote`.
- Clients stamp it in one place: `withMessageSender` wraps the context in client-runtime's `startThreadTurn`. Each app registers where its name setting lives with `setMessageSenderNameSource`. Web uses the client setting `senderName`. Mobile uses the preference `senderName`.
- `resolveUserMessagePresentation` exposes `senderName` for web and mobile to render.

Checks: `vp test run packages/contracts/src/orchestrationV2.multiplayer.test.ts packages/client-runtime/src/messageSender.test.ts`.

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

### Multiplayer: who sent what

- `packages/contracts/src/composerContext.ts`: `MessageSender` and `context.sender`
- `packages/contracts/src/orchestrationV2.ts`: the sender line in `withMessageSenderNote`
- `packages/contracts/src/orchestrationV2.multiplayer.test.ts`
- `packages/contracts/src/settings.ts`: client setting `senderName`
- `packages/client-runtime/src/messageSender.ts`
- `packages/client-runtime/src/messageSender.test.ts`
- `packages/client-runtime/package.json`: the `./message-sender` export
- `packages/client-runtime/src/operations/commands.ts`: `withMessageSender` in `startThreadTurn`
- `packages/client-runtime/src/userMessage.ts`: `senderName` in `resolveUserMessagePresentation`
- `apps/web/src/appInit.tsx`: registers the name source
- `apps/web/src/components/settings/SenderNameSettingsRow.tsx`
- `apps/web/src/components/settings/SettingsPanels.tsx`: the "Shared chats" section
- `apps/web/src/components/settings/settingsSearch.ts`: the `sender-name` entry
- `apps/web/src/components/chat/TimelineUserMessageRow.tsx`: name above the bubble and in the heading
- `apps/web/src/components/chat/QueuedRunsControl.tsx`: name above queued messages
- `apps/web/src/i18n/translations/`: regenerated catalogs
- `apps/mobile/src/App.tsx`: `installMessageSenderName()`
- `apps/mobile/src/features/multiplayer/`
- `apps/mobile/src/features/settings/SettingsFollowUpRouteScreen.tsx`: renders `SenderNameSection`
- `apps/mobile/src/features/threads/ThreadFeed.tsx`: name above the bubble
- `apps/mobile/src/persistence/mobile-preferences.ts`: preference `senderName`
- `apps/mobile/src/i18n/translations/`: regenerated catalogs
