import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { startSpokenReply } from "@t3tools/client-runtime/spoken-reply";
import type { SpeechSynthesisBackend } from "@t3tools/contracts/speechSynthesis";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";

import {
  acquireAudioSession,
  activateAudioSession,
  disposeAudioPlayer,
  releaseAudioSession,
} from "../../lib/audioSession";
import { runSpeech } from "../voice-input/voiceDestination";

export type CallReplyOutcome = "ended" | "stopped" | "failed";

let current: {
  readonly abort: AbortController;
  readonly settle: (outcome: CallReplyOutcome) => void;
  session: ReturnType<typeof acquireAudioSession> | null;
  player: AudioPlayer | null;
} | null = null;

export function stopCallReply(outcome: CallReplyOutcome = "stopped") {
  const playback = current;
  if (!playback) return;
  current = null;
  playback.abort.abort();
  if (playback.player) disposeAudioPlayer(playback.player);
  if (playback.session) void releaseAudioSession(playback.session).catch(() => {});
  playback.settle(outcome);
}

/** Reads one reply aloud through the environment's TTS; resolves once it has stopped playing. */
export async function speakCallReply(input: {
  readonly prepared: PreparedConnection;
  readonly backend: SpeechSynthesisBackend;
  readonly text: string;
}): Promise<{ readonly outcome: CallReplyOutcome; readonly error?: unknown }> {
  stopCallReply();
  let settle!: (outcome: CallReplyOutcome) => void;
  const done = new Promise<CallReplyOutcome>((resolve) => (settle = resolve));
  const playback: NonNullable<typeof current> = {
    abort: new AbortController(),
    settle,
    session: null,
    player: null,
  };
  current = playback;
  const live = () => current === playback;
  try {
    const url = await runSpeech(
      startSpokenReply(input.prepared, input.backend, input.text),
      playback.abort.signal,
    );
    if (!live()) return { outcome: await done };
    playback.session = acquireAudioSession("playback", () => stopCallReply());
    if (!(await activateAudioSession(playback.session)) || !live())
      return { outcome: live() ? (stopCallReply("failed"), await done) : await done };
    const player = createAudioPlayer(url, { updateInterval: 250 });
    playback.player = player;
    player.addListener("playbackStatusUpdate", (status) => {
      if (status.didJustFinish && current === playback) stopCallReply("ended");
    });
    player.play();
    return { outcome: await done };
  } catch (error) {
    if (!live()) return { outcome: await done };
    stopCallReply("failed");
    return { outcome: await done, error };
  }
}
