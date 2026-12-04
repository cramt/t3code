import { synthesizeEnvironmentSpeech } from "@t3tools/client-runtime/voice-input";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { SpeechSynthesisBackend } from "@t3tools/contracts";
import { msg } from "gt-react";
import { Atom } from "effect/reactivity";

import { toastManager } from "../../components/ui/toast";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { runEnvironmentSpeech } from "../runEnvironmentSpeech";

export type SpokenReplyPhase = "loading" | "playing";

/** What this window is reading aloud. One reply at a time: starting another stops this one. */
export const spokenReplyAtom = Atom.make<{
  readonly key: string;
  readonly phase: SpokenReplyPhase;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("spoken-reply"));

let current: {
  readonly key: string;
  readonly abort: AbortController;
  audio: HTMLAudioElement | null;
  url: string | null;
} | null = null;

export function stopSpokenReply(key?: string) {
  if (!current || (key !== undefined && current.key !== key)) return;
  const playback = current;
  current = null;
  playback.abort.abort();
  playback.audio?.pause();
  if (playback.url) URL.revokeObjectURL(playback.url);
  appAtomRegistry.set(spokenReplyAtom, null);
}

export async function speakReply(input: {
  /** Identifies the reply so its button can show progress and stop it. */
  readonly key: string;
  readonly prepared: PreparedConnection;
  readonly backend: SpeechSynthesisBackend;
  readonly text: string;
}) {
  stopSpokenReply();
  const playback: NonNullable<typeof current> = {
    key: input.key,
    abort: new AbortController(),
    audio: null,
    url: null,
  };
  current = playback;
  const live = () => current === playback;
  appAtomRegistry.set(spokenReplyAtom, { key: input.key, phase: "loading" });
  try {
    const wav = await runEnvironmentSpeech(
      synthesizeEnvironmentSpeech(input.prepared, { backend: input.backend, text: input.text }),
      { signal: playback.abort.signal },
    );
    if (!live()) return;
    playback.url = URL.createObjectURL(new Blob([new Uint8Array(wav)], { type: "audio/wav" }));
    playback.audio = new Audio(playback.url);
    playback.audio.addEventListener("ended", () => stopSpokenReply(input.key));
    await playback.audio.play();
    if (live()) appAtomRegistry.set(spokenReplyAtom, { key: input.key, phase: "playing" });
  } catch (cause) {
    if (!live()) return;
    stopSpokenReply(input.key);
    toastManager.add({
      type: "error",
      title: m(msg("Couldn’t read the reply aloud")),
      description: thrownErrorMessage(cause) ?? undefined,
    });
  }
}
