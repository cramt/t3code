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

### Tailnet trust and declared links

**Intent.** Machines on the user's tailnet use each other's servers with no pairing, tokens or shared secret. Tailscale has already authenticated every node by its WireGuard key, so a server asks the local tailscaled who a connection comes from and trusts the nodes its declaration names. Linked environments between declared servers are made and renewed without a pairing code. Upstream auth is unchanged: clients off the tailnet, or on undeclared nodes, pair and sign in as before. Tailnet trust is an extra way in, and only for requests that carry no credential. A credential that fails still fails.

**Declaration.** `T3CODE_TAILNET_CONFIG` names a JSON file (Effect Schema `TailnetConfigFile`; a file that does not decode stops the server):

- `trustedClients`: MagicDNS host labels (`saturn`) or ACL tags (`tag:t3-client`). A request from one of these nodes is the owner (administrative scopes).
- `links`: `{ node, urls, access }` per peer server. The server keeps a link to each of these, at that access.
- `proxySocket`: a Unix socket for a reverse proxy on the same host (see below).
- `tailscaledSocket`: defaults to `/var/run/tailscale/tailscaled.sock`.

**Who a request comes from.**

- Over TCP, the connection's own peer address. If it is a tailnet address (100.64.0.0/10 or `fd7a:115c:a1e0::/48`), the server asks tailscaled's LocalAPI (`/localapi/v0/whois`) for the node, and matches the node's MagicDNS label or tags against the declaration. Loopback and LAN addresses are never asked about. A `t3-tailnet-client` header over TCP is ignored.
- Over `proxySocket`, the proxy names the client in `t3-tailnet-client` (caddy: `header_up T3-Tailnet-Client {remote_host}`, which replaces any client-supplied value). Only connections accepted on that socket may name a client. File permissions decide who can open it, so the declaration owns this. The NixOS module gives the socket's directory to the proxy's group only. A header from any TCP connection, including loopback, is never read. This is why the trust cannot ride on a loopback check: on a hub, other users, containers and the preview gateway all reach loopback.
- If tailscaled cannot be asked, nobody is identified (fail closed). Answers are remembered for 10 seconds.
- Trust is ambient, like a cookie, so a request rides on it only if its `Host` is a tailnet name or address (no DNS rebinding) and it has no foreign `Origin` or cross-site `Sec-Fetch-Site`.

A trusted node gets one real session row per node (`tailnet-<StableID>`, "Tailnet · saturn" in Sharing & access), so WebSocket tickets, live-socket tracking and listings work unchanged. Revoking that row cuts its sockets, and the next request gets a new row. The declaration trusts the node, not the row, so stop trusting a node by removing it from the declaration.

**A node that relays others must never be a trusted client.** If a host proxies the public internet (or other users' traffic) to a server over the tailnet, its tailnet identity stands for all of them. Leave it out of `trustedClients` everywhere. Linking does not need trust, see below.

**Declared links are pushed.** Every hour (first round 20 s after start), a server asks each declared peer `GET /api/fork/tailnet/link-offer` whether it wants a link here. The peer identifies the caller by tailnet identity, finds its own declared link for that node, and answers with the access it declares, or null while its link is current (it renews inside the last 7 of 30 days). The server mints a one-time `peer-link` pairing code at that access and `POST`s it. The peer links to its own declared URLs for that node with the code, using upstream's normal OAuth peer-link flow. A code the peer does not use is revoked. Pulling a code instead would trust the caller's identity. Pushing trusts nothing: a forged offer just hands the receiver a code that the declared address refuses. So links work between servers that do not trust each other as clients. The link itself is an ordinary upstream link: a token, access ceilings, `linkOrigin` fencing, unlink. Upstream's link rules still apply: a managed policy can switch linked environments off, and URLs must be https, loopback or `*.ts.net`.

How it is wired, so it can be rebuilt: `fork/tailnet/TailnetTrust.ts` is a `Context.Reference` that defaults to off, so upstream's tests and every server without a declaration behave as upstream does. `EnvironmentAuth.authenticateRequest` consults it only in its "no credential" branch, which covers HTTP, WebSocket upgrades and the MCP approval page. `server.ts` provides the config from the environment, gives the HTTP server the proxy socket listener, and mounts the link routes and reconciler.

Checks: `vp test run src/fork/tailnet` in `apps/server`. To see it run, start two servers bound to this machine's tailnet address, each with a config that lists this machine's node in `links` (URL `http://<host>.<tailnet>.ts.net:<other port>`) and in `trustedClients` for one of them. Then:

```sh
curl -s http://<host>.<tailnet>.ts.net:<port>/api/auth/session | jq .authenticated   # true only where trusted
curl -s --unix-socket <proxySocket> -H 'Host: <host>.<tailnet>.ts.net' \
  -H 't3-tailnet-client: <another node's 100.x>' http://x/api/auth/session        # that node's verdict
node apps/server/src/bin.ts environment list --json --base-dir <base>            # links appear about 20 s after start
```

### Car mode (Android Auto)

**Intent.** Use the Android app in the car: hear when an agent finishes, fails, wants an approval or asks a question, and answer by voice. It works without T3 Connect and without the hosted relay, because the phone itself watches the user's servers.

**How it works.**

- Android Auto only shows third-party apps from approved categories. The messaging category fits, and it works entirely through notifications. So each thread becomes one `MessagingStyle` conversation: the agent is a `Person`, the user is "me". The notification has a Reply action (with `RemoteInput`, `SEMANTIC_ACTION_REPLY`, no UI) and an invisible Mark-as-read action (`SEMANTIC_ACTION_MARK_AS_READ`, no UI). `res/xml/automotive_app_desc.xml` and its `com.google.android.gms.car.application` meta-data list the app with Auto.
- A toggle starts a foreground service (`specialUse`). It does nothing except keep the process alive, so the JS runtime and its WebSocket connections stay up with the app closed. Its notification has a Stop action. It is not sticky: a restart without JS would hold nothing open.
- While the service runs, JS watches every thread shell. A thread is announced when its attention key changes: a new finished or failed run, or a new pending approval or question. Whatever is already true when car mode starts stays quiet. For approvals and questions, JS loads the thread detail to read the command or question aloud.
- A spoken reply lands in a native inbox in SharedPreferences first, then JS is signalled to drain it. A reply that arrives while JS is down is sent at the next start. The reply is appended to the conversation, which is how Auto confirms it was sent.
- JS maps the reply onto what the thread waits for, like the composer does. "yes"/"ok"/"approve" (English words, since that is what dictation returns for them) approves. Anything else declines with the words as feedback, or declines and steers with a message. A single question is answered by option label or in the user's own words. Otherwise the reply goes in as a normal message through the thread outbox.

**The build.** `T3CODE_FORK_BUILD=1` adjusts the production config (`apps/mobile/app.config.fork.ts`). The app keeps the production identity: "T3 Code", package `com.t3tools.t3code`, scheme `t3code` and T3's icons, so on Alex's phone it replaces the official app instead of sitting next to it. It is signed with the debug key, so Android won't upgrade the store or nightly app in place: uninstall that first (its paired environments go with it). This build is for Alex's own phone only and is never published, which is what [TRADEMARK.md](TRADEMARK.md) asks. EAS updates are off, because T3's update channel would swap in upstream's JS bundle and drop car mode. The `app.t3.codes` link filter is dropped, because that site's `assetlinks.json` lists T3's signing key, not this one.

No secrets are needed. Without Clerk keys there is no T3 Connect: sign-in, push relay and the managed relay are gone, but direct and Tailscale environments work, and so does car mode. `T3CODE_ANDROID_GOOGLE_SERVICES_FILE` is not needed either. The relay's FCM pushes are addressed to T3's package and can never reach this one. Keep `.env`/`.env.local` free of T3's Clerk and relay values when building, or the build picks them up.

```sh
nix develop .#android --command vp run fork:android   # prebuild + gradlew app:assembleRelease, debug-signed
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

`FORK_ANDROID_ABIS=arm64-v8a,x86_64` adds emulator ABIs. The build overwrites `apps/mobile/android`, so run `vp run mobile:install android` again before using the dev client.

**Testing with Android Auto.**

1. Install the APK, pair an environment, and open Settings → Notifications → Car mode. Turn on "Use with Android Auto" and allow notifications.
2. In the Android Auto app on the phone, tap the version number in Settings ten times to unlock developer settings. In the overflow menu → Developer settings, enable "Unknown sources", because sideloaded apps are hidden otherwise. On the phone, Settings → Apps → T3 Code → Notifications must be allowed.
3. Without a car, run the [Desktop Head Unit](https://developer.android.com/training/cars/testing/dhu): start the head unit server from Auto's developer menu, then `adb forward tcp:5277 tcp:5277 && desktop-head-unit`.
4. Start a turn from the desktop. When it finishes, Auto should announce the thread and read the reply. Answer with the voice button and check that the message reaches the thread.

**Checks.** `vp test run src/features/car-mode` in `apps/mobile`. The Kotlin tests (Robolectric, SDK 26/33/36) need a prebuilt `apps/mobile/android`: `./gradlew -Porg.gradle.java.installations.fromEnv=JDK21 :t3-car-mode:testDebugUnitTest` from there. They cover the notification shape and the reply → inbox handoff.

### Managed servers (Android)

**Intent.** The Android app comes up already signed in to the user's own servers, declared from outside the app the way an MDM would, so a phone needs no pairing by hand. This is the mobile half of tailnet trust: the phone (or its Tailscale app's node) is one of the servers' `trustedClients`, so a declared server hands it a session without any secret on the phone. Builds without a declaration behave as upstream does.

**Declaration.** The app's Android managed configuration (`RestrictionsManager`), key `servers`: a JSON array of `{ url, label? }`. An MDM sets it, or root writes it straight into `/data/system/users/0/res_com.t3tools.t3code.xml` (`<entry key="servers" type="s">…</entry>`). The app reads it once per start, so whoever changes it force-stops the app. An empty, missing or malformed value means no declared servers.

**How it works, so it can be rebuilt.**

- Upstream already has platform-managed environments: `PlatformConnectionSource.registrations` emits the full set, and the registry installs each one (taking over a saved environment with the same id), removes the ones that drop out, and refuses to let the user remove them. Desktop uses this for its local backends. Mobile's source was `Stream.empty`. The fork's source emits a `BearerConnectionRegistration` per declared server.
- Each round, per declared server: read its `/.well-known/t3/environment` for the environment id and name, keep the cached session if it still works (`/api/auth/session`) and isn't inside its last 7 days, else mint one: `POST /api/auth/pairing-token` with no credential (tailnet trust answers it) and redeem the code at `/oauth/token` as a bearer session. Rounds run at start and every 5 minutes.
- Each server's id, name and session are cached in secure storage and emitted before the first round, so the app lists its servers at once offline. A server that can't be reached keeps its last entry. A declared server that was never reached is left out until it is.
- `modules/t3-managed-config` is the native bridge: `getString(key)` off `RestrictionsManager.getApplicationRestrictions()`.

Checks: `vp test run src/features/managed-servers` in `apps/mobile`.

### Quota-gated tasks

**Intent.** A scheduled task that runs whenever provider quota would otherwise go unused, so long unattended work (batches that take hours) spends only what's spare and never what a busy week of hand-driven work needs. It replaces a timer outside T3 that read the quota and fired a webhook task.

**The schedule.** `{ type: "quota", checkEveryMs, minWeeklySurplus, minSessionLeft, minFreeGiB?, cooldownMs? }`. Every `checkEveryMs` (at least a minute) the server decides, and a run happens only when all of these hold:

- **The project has no live top-level thread.** A run takes hours, and a second one would write into the same checkout. This is per project, not per task, so a person working in that project also holds it. Live is a turn in flight or any pending background work, awaited or not: a run whose turn ended on an unawaited build is still going, and its build will wake it (chancellor batch 62 started under batch 61 that way). It needs no record of which thread a task launched.
- **The server didn't just start.** A restart interrupts every turn and resumes it a minute or two later, so for 10 minutes after the server starts nothing is started (batch 63 started 2 minutes after a deploy, under batch 61).
- **The runs aren't dying at once.** Three top-level threads started within 30 minutes hold the task for 3 hours from the last start: something makes every run give up (a dirty tree a dead run left did it 45 times in six hours).
- **The cooldown has passed**, when `cooldownMs` is set: at least that long since the task's last start (`lastRunAt`). Without one a quota task starts at every check that passes, so a task with spare quota and nothing new to do runs back to back (the runner overseer ran three times in two hours, 2026-12-02). It counts from the start because the live-thread hold already covers the run itself. Checked first, since it needs no quota refresh.
- **The disks have room**, when `minFreeGiB` is set: the project's checkout, the temp dir and the server's data dir. A run on a full disk dies mid-turn with every shell call failing (2026-11-28). Effect's FileSystem has no `statfs`, hence `node:fs/promises` there.
- **The quota is ahead of pace.** Pace is per window: an account's weekly surplus is what's left minus the share of the week still to run, so idle nights bank surplus. The pool is judged as a whole: the surplus is summed over its accounts with more than 5% of their week left. A fill-first hub drains one account and then falls over to the next, so one account behind pace is fine while another has room: judging only the reset-first account held every run for days while the other account sat 98% unused (2026-12-07 to 12-09). The session (5-hour) window judged is the account spent next, the one whose week resets soonest with more than 5% left, and it must have `minSessionLeft` left. A window with no reset time hasn't started and reads as wholly left. Model-scoped weekly windows are ignored.
- **No other quota task started this tick**, so the next decision reads quota that counts the run just started.

The accounts are a usage hub's (`UsageLimitSources`, such as a CLIProxyAPI pool) for the task's provider driver, else the provider instance's own login. Both are refreshed before each decision, because background polling only runs while a client is connected, and an unattended server would otherwise judge stale readings. A held check moves `nextRunAt` on without touching the run status; the reason is logged ("Quota gate"). Run now ignores the gate.

**How it is wired, so it can be rebuilt.** The pure decision is `apps/server/src/fork/quota/quotaVerdict.ts`; `QuotaGate.ts` gathers its inputs. `ScheduledTaskService.runDueTasks` asks the gate before a scheduled fire of a quota task, through `Effect.serviceOption`, so a server without the gate holds quota tasks instead of failing. `Schedule.ts` schedules the checks like an interval. The web, mobile and mobile-nitro editors show a quota task's thresholds read-only and save its schedule unchanged: it's meant to be declared, not edited by hand. No migration: the schedule is JSON in the existing column, and every gate input is either live or derived from threads.

Checks: `vp test run src/fork/quota src/scheduledTasks` in `apps/server`.

### Upstream-triggered tasks

**Intent.** A scheduled task that runs when an upstream branch has commits the fork lacks, so the fork's sync runs when there is something to merge, rather than on a timer that mostly finds nothing or lets a big merge pile up.

**The schedule.** `{ type: "upstream", checkEveryMs, upstream, base, cooldownMs? }`, where `upstream` and `base` are remote-tracking refs in the project's checkout, written `<remote>/<branch>` (`upstream/main`, `origin/main`). Every `checkEveryMs` (at least a minute) the server fetches just those two branches in the checkout (a remote like upstream carries tens of thousands of pull request branches, and fetching them all outruns the check) and runs the task when all of these hold:

- **`base` doesn't contain `upstream`'s head.** A sync someone already pushed holds it.
- **The task hasn't run for that head yet.** A run that ends without merging leaves upstream ahead, and firing again on the same head would only repeat it; the next upstream commit retries. The head a run started for is kept in `<stateDir>/fork-upstream/<task id>`, so a restart doesn't fire again.
- **The project has no live top-level thread, and its runs aren't dying at once**: the same project hold as quota tasks.
- **The cooldown has passed**, when `cooldownMs` is set, counted like a quota task's. Upstream lands commits through the day, so without one a sync runs for nearly every hourly check (nine runs in 24h, 2026-12-04), each a full merge and check. A head that arrives while the task cools isn't marked fired, so the first check after the cooldown runs for the newest head. Checked first, before the fetch.

A failed fetch or a missing ref holds the check with its reason logged ("Upstream gate"). Run now ignores the gate.

**How it is wired, so it can be rebuilt.** The pure decision is `apps/server/src/fork/upstream/upstreamVerdict.ts`; `UpstreamGate.ts` fetches through `VcsProcess` and reads the refs. The project hold is shared with the quota gate in `apps/server/src/fork/projectHold.ts`. `ScheduledTaskService.runDueTasks` asks the gate like the quota gate, `Schedule.ts` schedules the checks like an interval, and the web and mobile editors show it read-only and save it unchanged (their `declared` draft field holds either kind).

Checks: `vp test run src/fork src/scheduledTasks` in `apps/server`.

### Spoken replies (Kokoro)

**Intent.** Hear the agent's final reply of a turn read aloud by a Kokoro-82M server the owner runs next to T3 (luna's GPU): automatically as a turn finishes in the open thread, or from a speaker button on any reply. No key, no quota, nothing sent to a cloud. Web and desktop; mobile hears replies through car mode and calls. It was Gemini TTS (plus Gemini dictation) until 2026-12-06, when upstream shipped read aloud and the fork moved onto it; nobody used Gemini, so it went.

**How it works, so it can be rebuilt.**

- Upstream's read aloud owns the transport: `POST /api/voice/synthesis/:provider/stream` starts speech and hands back a token, and `SPEECH_SYNTHESIS_AUDIO_PATH?token=` streams MP3 as it is made (`SpeechSynthesisStreams`). The fork adds one provider, `kokoro`, to `SpeechSynthesisProvider`. `apps/server/src/speech/kokoro.ts` (`KokoroSpeech`) POSTs `{input, voice, speed}` to `<speechSynthesisEndpoints.kokoro>/v1/audio/speech` per sentence-split piece (`splitReadAloudSpans`, 1,000 characters), reads the whole 16-bit WAV, and yields upstream's `SpeechSynthesisPart`s: MP3 and the PCM the word aligner times. `synthesisStreams.ts` and the `synthesisModels` handler branch to it like they do to `local`, through `KokoroSpeech.optional` so upstream's tests need no Kokoro mock. An empty endpoint gives an empty catalog with an error and fails speech as `unavailable`.
- The server setting `speechSynthesisEndpoints.kokoro` is written only by the owner's settings file and blanked in what clients get. The `spokenReplyProviders` capability lists `kokoro` only while it is set (read per descriptor).
- Clients keep the fork's own UX rather than upstream's read-aloud bar. The client setting `spokenReplies` is `null` (off) or `{environmentId, backend, autoSpeak}`, where `backend` is the `SpeechSynthesisBackend` union (one Kokoro member; a saved Gemini voice decodes to Kokoro's default). `startSpokenReply` (client-runtime `./spoken-reply`) turns the reply's Markdown into prose with upstream's `readAloudText` and starts synthesis, resolving with the stream URL; web plays it in an `Audio` element and mobile in expo-audio.
- Web: `SpokenRepliesAutoPlayer` (mounted in `ChatView`) watches the open thread's latest run and speaks the run's last assistant message once when it completes, never a reply that was already there when the thread opened. `SpeakReplyButton` sits in the assistant meta row. One module-level player (`spokenReplyPlayer.ts`) plays one reply at a time.

Checks: `vp test run src/speech/kokoro.test.ts src/environment/ServerEnvironment.test.ts` in `apps/server`, `vp test run src/speech/spokenReplies` in `apps/web`.

**Declared defaults.** A server's settings can declare `voice: { transcription, replies }` (nixconf sets it on luna). `transcription` is `local` (the server's own speech model) or a cloud provider it forwards to. A device that has never chosen a dictation destination adopts the declaring server as a grant whose id starts with `declared:`, so every client dictates the same way without a click, and a changed declaration replaces only those grants; when several servers declare, the lowest environment id wins so all devices agree. On Android, where "This device" and "never chose" are both a null grant, choosing This device leaves a marker file that opts the install out. `replies` is the voice for spoken replies and calls through that server, and it wins over a device's own pick (the web settings show it read-only). `packages/client-runtime/src/voiceDefaults.ts` picks the server; each app's `declaredVoice.ts` adopts it.

### Call mode

**Intent.** A hands-free conversation with a thread, like a phone call: the phone button next to the mic starts it, then it listens until you stop talking (about 1.3 s of quiet), sends what you said, waits for the run that message started, reads the final reply aloud, and listens again. Starting a call on a new-thread draft creates the thread with the first sentence. The red phone hangs up; ✓ on the recording sends now, ✕ hangs up, and a dictation error ends the call with the error showing. Web, desktop and Android.

**How it works, so it can be rebuilt.**

- `packages/client-runtime/src/callMode.ts` owns the timing shared by both apps: the end-of-speech detector over meter levels (threshold rides a noise floor learned from every sample, falling fast and rising slowly; a floor that only learns from quiet samples never learns road noise, and then a call in a car never stops listening), the call state machine (`listening → sending → thinking → speaking → listening`, stale events ignored), which run a send started (the first to settle that isn't the run latest at send time), and a registry-agnostic store keyed by thread. The store outlives the composer because a draft's first send swaps in the new thread's composer under the same thread id.
- Each platform drives it from its composer with its own dictation as the ear and its own send as the mouth, so nothing about drafts, attachments or queued follow-ups is duplicated. Web submits while transcribing (upstream's finish-then-send); Android awaits dictation's `stop()` and sends on the next render, because its send reads the draft from that render.
- Replies are spoken through `startSpokenReply` with the spoken-replies voice when a device set one up. Otherwise a call speaks through the thread's environment if it declares a reply voice, else through the one that declares for every device (`replyEnvironment`, lowest id like dictation), else the thread's own Kokoro in its default voice. A call suppresses spoken replies' auto-player on its thread so nothing speaks twice.
- Android keeps the screen on during a call and plays through `audioSession`'s playback ownership. Upstream's expo-audio config has no background recording, so the app must stay in the foreground.

Checks: `vp test run src/callMode.test.ts` in `packages/client-runtime`.

### CLIProxyAPI v8 management API

**Intent.** The usage hub client talks to CLIProxyAPI 8.2+, which retired the built-in `/v0/management` routes (they return 404, [router-for-me/CLIProxyAPI#9463](https://github.com/router-for-me/CLIProxyAPI/pull/9463)). Upstream still calls v0, so this is a fork divergence. Drop it when upstream moves to v8; v8-only also means the client no longer works with hubs older than 8.2.

**How it is wired, so it can be rebuilt.** `management()` in `apps/server/src/usage/cliproxyApi.ts` builds `v8/management/<path>`, and the paths moved: `auth-files` → `credentials` (same `{files}` shape), `auth-files/models` → `credentials/models`, `api-call` → `requests/api-call`, `reset-quota` → `routing/cooldown/reset`. That last one is the same handler with the same `{auth_index}` body: after a Codex reset credit is redeemed it clears the hub's routing cooldown so the account serves again at once. The plugin quota routes v8 points at are for plugin-owned quota, which is not what this is.

Checks: `vp test run src/usage` in `apps/server`.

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

### Tailnet trust and declared links

- `apps/server/src/fork/tailnet/`
- `apps/server/src/auth/EnvironmentAuth.ts`: `TailnetTrust` in the no-credential branch of `authenticateRequest`
- `apps/server/src/server.ts`: `TailnetConfig.layerFromEnv`, `attachProxySocket`, `TailnetTrust.layer` for auth and routes, `TailnetLinks.layer`

### Car mode (Android Auto)

- `apps/mobile/modules/t3-car-mode/expo-module.config.json`
- `apps/mobile/modules/t3-car-mode/android/build.gradle`
- `apps/mobile/modules/t3-car-mode/android/src/main/AndroidManifest.xml`
- `apps/mobile/modules/t3-car-mode/android/src/main/res/xml/automotive_app_desc.xml`
- `apps/mobile/modules/t3-car-mode/android/src/main/res/drawable/car_mode_mark.xml`
- `apps/mobile/modules/t3-car-mode/android/src/main/java/expo/modules/t3carmode/CarConversations.kt`
- `apps/mobile/modules/t3-car-mode/android/src/main/java/expo/modules/t3carmode/CarModeReceiver.kt`
- `apps/mobile/modules/t3-car-mode/android/src/main/java/expo/modules/t3carmode/CarModeService.kt`
- `apps/mobile/modules/t3-car-mode/android/src/main/java/expo/modules/t3carmode/T3CarModeModule.kt`
- `apps/mobile/modules/t3-car-mode/android/src/test/java/expo/modules/t3carmode/CarConversationsTest.kt`
- `apps/mobile/src/features/car-mode/carModeNative.ts`
- `apps/mobile/src/features/car-mode/carModeLogic.ts`
- `apps/mobile/src/features/car-mode/carModeLogic.test.ts`
- `apps/mobile/src/features/car-mode/carModeRuntime.ts`
- `apps/mobile/src/features/car-mode/CarModeSettingsSection.tsx`
- `apps/mobile/src/App.tsx`: `installCarMode()` in the app service list
- `apps/mobile/src/features/settings/SettingsNotificationsRouteScreen.tsx`: `<CarModeSettingsSection />` in both branches
- `apps/mobile/src/features/settings/SettingsRouteScreen.tsx`: the Notifications row in builds without T3 Connect
- `apps/mobile/src/i18n/translations/`: car mode strings
- `apps/mobile/app.config.fork.ts`
- `apps/mobile/app.config.ts`: `applyForkBuild` wraps the default export
- `scripts/fork/build-android.ts`
- `package.json`: the `fork:android` script
- `flake.nix`: SDK 37 and build-tools 37.0.0 next to 36, ktlint, detekt, and `JDK21` for Robolectric

### Managed servers (Android)

- `apps/mobile/modules/t3-managed-config/expo-module.config.json`
- `apps/mobile/modules/t3-managed-config/android/build.gradle`
- `apps/mobile/modules/t3-managed-config/android/src/main/AndroidManifest.xml`
- `apps/mobile/modules/t3-managed-config/android/src/main/java/expo/modules/t3managedconfig/T3ManagedConfigModule.kt`
- `apps/mobile/src/features/managed-servers/managedServers.ts`
- `apps/mobile/src/features/managed-servers/managedServersLogic.ts`
- `apps/mobile/src/features/managed-servers/managedServersLogic.test.ts`
- `apps/mobile/src/connection/platform.ts`: `managedServerRegistrations` as the platform connection source

### Quota-gated tasks

- `packages/contracts/src/scheduledTask.ts`: the `quota` schedule in both schedule unions
- `apps/server/src/fork/quota/`
- `apps/server/src/fork/projectHold.ts`: the project hold, shared with upstream-triggered tasks
- `apps/server/src/scheduledTasks/Schedule.ts`: a quota task's next check, and `isSameSchedule`
- `apps/server/src/scheduledTasks/ScheduledTaskService.ts`: the gate before a scheduled fire of a quota task
- `apps/server/src/orchestration-v2/runtimeLayer.ts`: `QuotaGate.layer` for the scheduled task service
- `apps/server/src/orchestration-v2/runtimeLayer.test.ts`: the quota and upstream gates' inputs (`UsageLimitSources`, `VcsProcess`) for the scheduled-task test layer
- `apps/web/src/components/settings/scheduledTasksSettings.logic.ts`: the quota label, draft mode and pass-through
- `apps/web/src/components/settings/ScheduledTasksSettings.tsx`: the empty draft's `declared`, and the read-only thresholds
- `apps/mobile/src/features/settings/scheduledTaskDraft.ts`: the quota draft mode and pass-through
- `apps/mobile/src/features/settings/SettingsScheduledTasksRouteScreen.tsx`: the quota label and the read-only thresholds
- `apps/mobile-nitro/src/features/settings/scheduledTaskForm.ts`: the quota draft mode, pass-through and label
- `apps/mobile-nitro/src/features/settings/ScheduledTasksScreen.tsx`: the read-only thresholds (`declaredScheduleSummary`)

### Upstream-triggered tasks

- `packages/contracts/src/scheduledTask.ts`: the `upstream` schedule in both schedule unions, sharing the quota schedule's `cooldownMs`
- `apps/server/src/fork/upstream/`
- `apps/server/src/fork/projectHold.ts`
- `apps/server/src/scheduledTasks/Schedule.ts`: an upstream task's next check, and `isSameSchedule`
- `apps/server/src/scheduledTasks/ScheduledTaskService.ts`: the gate before a scheduled fire of an upstream task
- `apps/server/src/orchestration-v2/runtimeLayer.ts`: `UpstreamGate.layer` for the scheduled task service
- `apps/web/src/components/settings/scheduledTasksSettings.logic.ts`: the upstream label, draft mode, and `DeclaredSchedule`
- `apps/web/src/components/settings/ScheduledTasksSettings.tsx`: the read-only upstream description, with its cooldown
- `apps/mobile/src/features/settings/scheduledTaskDraft.ts`: the upstream draft mode and pass-through
- `apps/mobile/src/features/settings/SettingsScheduledTasksRouteScreen.tsx`: the upstream label and the read-only description
- `apps/mobile-nitro/src/features/settings/scheduledTaskForm.ts`: the upstream draft mode, pass-through and label
- `apps/mobile-nitro/src/features/settings/ScheduledTasksScreen.tsx`: the read-only description
- `apps/web/src/i18n/translations/`, `apps/mobile/src/i18n/translations/`: its strings
- `apps/server/src/provider/agentContextBudget.json`: the larger MCP tool list
- `apps/server/src/provider/AgentContextBudget.test.ts`: the quota gate's input (`UsageLimitSources`) for the measured runtime layer

### Spoken replies (Kokoro)

- `packages/contracts/src/speechSynthesis.ts`
- `packages/contracts/package.json`: the `./speechSynthesis` export
- `packages/contracts/src/readAloud.ts`: `kokoro` in `SpeechSynthesisProvider` and `READ_ALOUD_LABELS`
- `packages/contracts/src/settings.ts`: client setting `spokenReplies`
- `packages/contracts/src/environment.ts`: the `spokenReplyProviders` capability
- `packages/client-runtime/src/spokenReply.ts`
- `packages/client-runtime/package.json`: the `./spoken-reply` export
- `apps/server/src/speech/kokoro.ts`
- `apps/server/src/speech/kokoro.test.ts`
- `apps/server/src/speech/synthesisStreams.ts`: the `kokoro` branch
- `apps/server/src/speech/http.ts`: the `kokoro` catalog branch
- `apps/server/src/serverSettings.ts`: `speechSynthesisEndpoints` blanked for clients
- `apps/server/src/server.ts`: `KokoroSpeech.layer` merged with `CloudSpeech.layer`
- `apps/server/src/environment/ServerEnvironment.ts`: the `spokenReplyProviders` capability
- `apps/server/src/environment/ServerEnvironment.test.ts`: its test
- `apps/web/src/speech/spokenReplies/`
- `apps/web/src/components/settings/SpokenRepliesSettings.tsx`
- `apps/web/src/components/settings/VoiceSettingsPanel.tsx`: `<SpokenRepliesSettings />`
- `apps/web/src/components/settings/settingsSearch.ts`: the spoken-reply entries
- `apps/web/src/components/ChatView.tsx`: `<SpokenRepliesAutoPlayer />`
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`: `<SpeakReplyButton />` in the assistant meta row
- `apps/web/src/i18n/translations/`: its strings
- `docs/user/voice-input.md`: the pointer to declared defaults
- `docs/user/spoken-replies.md`
- `docs/user/README.md`: the Spoken replies entry
- `packages/contracts/src/settings.ts`: server setting `voice` (`ServerVoiceDefaults`) and its patch; server setting `speechSynthesisEndpoints`
- `packages/client-runtime/src/voiceDefaults.ts`
- `packages/client-runtime/package.json`: the `./voice-defaults` export
- `apps/web/src/speech/declaredVoice.ts`
- `apps/web/src/speech/voiceConsent.ts`: `chooseAudioDestination` takes the grant id, so a declared grant can be marked
- `apps/web/src/speech/DeclaredVoiceAdopter.tsx`
- `apps/web/src/components/ChatView.tsx`: `<DeclaredVoiceAdopter />`
- `apps/web/src/speech/spokenReplies/useSpokenReplyVoice.ts`: the declared voice wins
- `apps/mobile/src/features/voice-input/declaredVoice.ts`
- `apps/mobile/src/features/voice-input/voiceDestination.ts`: `voiceGrantReadyAtom`, and `chooseVoiceDestination`'s grant id
- `apps/mobile/src/features/settings/SettingsVoiceRouteScreen.tsx`: This device opts out of the declared default
- `apps/mobile/src/features/threads/ThreadComposer.tsx`: `useAdoptDeclaredVoice()`

### Call mode

- `packages/client-runtime/src/callMode.ts`
- `packages/client-runtime/src/callMode.test.ts`
- `packages/client-runtime/package.json`: the `./call-mode` export
- `packages/contracts/src/speechSynthesis.ts`: `DEFAULT_SPEECH_SYNTHESIS_BACKEND`
- `apps/web/src/speech/callMode/`
- `apps/web/src/speech/spokenReplies/readFinalReply.ts`
- `apps/web/src/speech/spokenReplies/spokenReplyPlayer.ts`: `speakReply` resolves with how playback ended
- `apps/web/src/speech/spokenReplies/SpokenRepliesAutoPlayer.tsx`: quiet while a call is on the thread
- `apps/web/src/components/settings/SpokenRepliesSettings.tsx`: the shared default voice, and the declared voice read-only
- `apps/web/src/components/chat/ChatComposer.tsx`: `useComposerCall` and `<ComposerCallButton />` beside the mic
- `apps/mobile/src/features/call-mode/`
- `apps/mobile/src/features/voice-input/voiceDestination.ts`: `spokenReplyConnectionAtom`
- `apps/mobile/src/features/threads/ThreadComposer.tsx`: `useComposerCall` and `<ComposerCallControl />` beside the mic
- `apps/mobile/src/components/ui/AppSymbol.android.tsx`: the `phone` and `phone.down.fill` symbols
- `apps/web/src/i18n/translations/`, `apps/mobile/src/i18n/translations/`: its strings

### CLIProxyAPI v8 management API

- `apps/server/src/usage/cliproxyApi.ts`: the `v8/management` prefix and moved paths
- `apps/server/src/usage/cliproxyApi.test.ts`: the v8 paths
- `apps/server/src/usage/UsageLimitSources.test.ts`: the v8 paths
- `apps/web/test/fixtures/usage-limits-hub/hub.mjs`: the v8 paths
