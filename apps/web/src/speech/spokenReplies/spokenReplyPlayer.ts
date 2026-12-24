import { startSpokenReply } from "@t3tools/client-runtime/spoken-reply";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { SpeechSynthesisBackend } from "@t3tools/contracts/speechSynthesis";
import { getMessages, msg } from "gt-react";
import * as Atom from "effect/reactivity/Atom";

import { toastManager } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { runEnvironmentSpeech } from "../runEnvironmentSpeech";

export type SpokenReplyPhase = "loading" | "playing";

/** What this window is reading aloud. One reply at a time: starting another stops this one. */
export const spokenReplyAtom = Atom.make<{
  readonly key: string;
  readonly phase: SpokenReplyPhase;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("spoken-reply"));

export type SpokenReplyOutcome = "ended" | "stopped" | "failed";

let current: {
  readonly key: string;
  readonly abort: AbortController;
  readonly settle: (outcome: SpokenReplyOutcome) => void;
  audio: HTMLAudioElement | null;
} | null = null;

export function stopSpokenReply(key?: string, outcome: SpokenReplyOutcome = "stopped") {
  if (!current || (key !== undefined && current.key !== key)) return;
  const playback = current;
  current = null;
  playback.settle(outcome);
  playback.abort.abort();
  if (playback.audio) {
    playback.audio.pause();
    // Drops the stream's connection, so the environment stops making speech nobody hears.
    playback.audio.removeAttribute("src");
    playback.audio.load();
  }
  appAtomRegistry.set(spokenReplyAtom, null);
}

export async function speakReply(input: {
  /** Identifies the reply so its button can show progress and stop it. */
  readonly key: string;
  readonly prepared: PreparedConnection;
  readonly backend: SpeechSynthesisBackend;
  readonly text: string;
}): Promise<SpokenReplyOutcome> {
  stopSpokenReply();
  let settle!: (outcome: SpokenReplyOutcome) => void;
  const outcome = new Promise<SpokenReplyOutcome>((resolve) => (settle = resolve));
  const playback: NonNullable<typeof current> = {
    key: input.key,
    abort: new AbortController(),
    settle,
    audio: null,
  };
  current = playback;
  const live = () => current === playback;
  appAtomRegistry.set(spokenReplyAtom, { key: input.key, phase: "loading" });
  try {
    const url = await runEnvironmentSpeech(
      startSpokenReply(input.prepared, input.backend, input.text),
      { signal: playback.abort.signal },
    );
    if (!live()) return outcome;
    playback.audio = new Audio(url);
    playback.audio.addEventListener("ended", () => stopSpokenReply(input.key, "ended"));
    await playback.audio.play();
    if (live()) appAtomRegistry.set(spokenReplyAtom, { key: input.key, phase: "playing" });
  } catch (cause) {
    if (!live()) return outcome;
    stopSpokenReply(input.key, "failed");
    const m = await getMessages();
    toastManager.add({
      type: "error",
      title: m(msg("Couldn’t read the reply aloud")),
      description: thrownErrorMessage(cause) ?? undefined,
    });
  }
  return outcome;
}
