import { useAtomValue } from "@effect/atom-react";
import { createEndpointer, settledCallRun } from "@t3tools/client-runtime/call-mode";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { deriveLatestThreadRun } from "@t3tools/client-runtime/state/thread-execution";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import type { SharedValue } from "react-native-reanimated";

import * as Dialog from "../../components/ui/Dialog";
import { useStableCallback } from "../../lib/useStableCallback";
import { environmentThreadDetails } from "../../state/threads";
import { useReplyVoice } from "../voice-input/declaredVoice";
import { spokenReplyConnectionAtom } from "../voice-input/voiceDestination";
import { speakCallReply } from "./callReplyPlayer";
import { dispatchCall, endCall, useCallPhase } from "./callModeStore";
import { readFinalReply } from "./readFinalReply";

const NO_THREAD = Atom.make(null).pipe(Atom.withLabel("call-mode:no-thread"));
const NO_CONNECTION = Atom.make(null).pipe(Atom.withLabel("call-mode:no-connection"));
const LEVEL_SAMPLE_MS = 100;
// The send's run should appear within seconds; past this the send didn't happen.
const NO_RUN_GIVE_UP_MS = 20_000;
const KEEP_AWAKE_TAG = "t3-call-mode";

type Dictation = {
  readonly state: VoiceInputState;
  /** The meter's recent samples, newest last, normalized 0–1 above a -60 dB floor. */
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly start: () => void;
  /** Settles once the transcript is in the draft. */
  readonly stop: () => Promise<unknown> | void;
  readonly cancel: () => void;
};

/**
 * Runs a call through this composer: dictation fills the draft, the composer's own send posts it,
 * and the thread's runs say when the agent has answered. Shares its timing with web through
 * client-runtime's call-mode module.
 */
export function useComposerCall(input: {
  readonly thread: ScopedThreadRef | null;
  readonly dictation: Dictation;
  readonly disabled: boolean;
  readonly readDraft: () => string;
  readonly send: () => Promise<void> | void;
}) {
  const gt = useGT();
  const { dictation, disabled } = input;
  // Effects key on the thread; a ref object rebuilt each render must not restart them.
  const key = input.thread ? scopedThreadKey(input.thread) : null;
  const [stable, setStable] = useState({ key, thread: input.thread });
  if (stable.key !== key) setStable({ key, thread: input.thread });
  const thread = stable.thread;

  const call = useCallPhase(thread);
  const replyVoice = useReplyVoice(thread?.environmentId ?? null);
  const prepared = useAtomValue(
    replyVoice ? spokenReplyConnectionAtom(replyVoice.environmentId) : NO_CONNECTION,
  );
  const structure = useAtomValue(
    call && thread ? environmentThreadDetails.quietThreadAtom(thread) : NO_THREAD,
  );
  const latestRun = structure ? deriveLatestThreadRun(structure.projection) : null;
  const latestRunId = latestRun?.runId ?? null;
  const latestStatus = latestRun?.status ?? null;
  const readLevel = useStableCallback(() => dictation.audioLevels.value.at(-1) ?? 0);
  const readLatestRunId = useStableCallback(() => latestRunId);
  const startDictation = useStableCallback(() => dictation.start());
  const stopDictation = useStableCallback(() => dictation.stop());
  const cancelDictation = useStableCallback(() => dictation.cancel());
  const send = useStableCallback(() => input.send());
  const readDraft = useStableCallback(() => input.readDraft());
  const afterSendRef = useRef<RunId | null>(null);
  const replyRef = useRef("");
  const phase = call?.phase ?? null;
  const inCall = call !== null;
  const dictationPhase = dictation.state.phase;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the screen on for the call; Android pauses recording when the app backgrounds
  useEffect(() => {
    if (!inCall) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    return () => void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
  }, [inCall]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the microphone when the call hands the turn back to the person
  useEffect(() => {
    if (phase !== "listening" || disabled || dictationPhase !== "idle") return;
    startDictation();
  }, [phase, disabled, dictationPhase, startDictation]);

  const lastDictationPhase = useRef(dictationPhase);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the person's own taps on the dictation controls apart from the call's
  useEffect(() => {
    const previous = lastDictationPhase.current;
    lastDictationPhase.current = dictationPhase;
    if (!thread || !inCall) return;
    // The error stays in the composer; listening again would only repeat it.
    if (dictationPhase === "error") {
      endCall();
      return;
    }
    // The call marks itself sending before it stops a recording, so a change here while still
    // listening came from the person: ✓ sends now, ✕ hangs up.
    if (phase !== "listening" || previous !== "recording") return;
    if (dictationPhase === "idle") endCall();
    else if (dictationPhase === "transcribing" || dictationPhase === "post-processing") {
      afterSendRef.current = readLatestRunId();
      dispatchCall(thread, { type: "speech-ended" });
    }
  }, [thread, inCall, phase, dictationPhase, readLatestRunId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- samples the meter on a timer, since silence produces no level changes to render on
  useEffect(() => {
    if (!thread || phase !== "listening" || dictationPhase !== "recording") return;
    const endpointer = createEndpointer();
    const timer = setInterval(() => {
      const decision = endpointer.push(readLevel(), Date.now());
      if (decision !== "ended") return;
      clearInterval(timer);
      afterSendRef.current = readLatestRunId();
      dispatchCall(thread, { type: "speech-ended" });
      void stopDictation();
    }, LEVEL_SAMPLE_MS);
    return () => clearInterval(timer);
  }, [thread, phase, dictationPhase, readLevel, readLatestRunId, stopDictation]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends on the render after the transcript lands, so the composer's send sees the new draft
  useEffect(() => {
    if (!thread || phase !== "sending" || dictationPhase !== "idle") return;
    if (!readDraft().trim()) {
      dispatchCall(thread, { type: "send-failed" });
      return;
    }
    void send();
    dispatchCall(thread, { type: "sent", afterRunId: afterSendRef.current });
  }, [thread, phase, dictationPhase, readDraft, send]);

  const afterRunId = call?.phase === "thinking" ? call.afterRunId : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the agent's run settles from a server push
  useEffect(() => {
    if (!thread || afterRunId === undefined) return;
    const settled = settledCallRun(
      latestRunId && latestStatus ? { runId: latestRunId, status: latestStatus } : null,
      afterRunId,
    );
    if (settled === null) {
      if (latestRunId !== afterRunId) return;
      const giveUp = setTimeout(
        () => dispatchCall(thread, { type: "run-settled", reply: null }),
        NO_RUN_GIVE_UP_MS,
      );
      return () => clearTimeout(giveUp);
    }
    let cancelled = false;
    void (settled.completed ? readFinalReply(thread, settled.runId) : Promise.resolve(null)).then(
      (reply) => {
        if (cancelled) return;
        replyRef.current = reply?.text ?? "";
        dispatchCall(thread, {
          type: "run-settled",
          reply: reply ? { messageId: reply.id, text: reply.text } : null,
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [thread, afterRunId, latestRunId, latestStatus]);

  const speakingId = call?.phase === "speaking" ? call.messageId : null;
  const readPrepared = useStableCallback(() => prepared);
  const readReplyBackend = useStableCallback(() => replyVoice?.backend ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the reply through the phone's audio output
  useEffect(() => {
    if (!thread || speakingId === null) return;
    const connection = readPrepared();
    const backend = readReplyBackend();
    if (!connection || !backend) {
      dispatchCall(thread, { type: "spoken" });
      return;
    }
    void speakCallReply({
      prepared: connection,
      backend,
      text: replyRef.current,
    }).then(({ outcome, error }) => {
      if (outcome === "failed")
        Dialog.alert(
          gt`Couldn’t read the reply aloud`,
          error instanceof Error ? error.message : undefined,
        );
      dispatchCall(thread, { type: "spoken" });
    });
  }, [thread, speakingId, readPrepared, readReplyBackend, gt]);

  const wasInCall = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hanging up mid-sentence drops that recording instead of sending it
  useEffect(() => {
    if (call) {
      wasInCall.current = true;
      return;
    }
    if (!wasInCall.current) return;
    wasInCall.current = false;
    if (dictationPhase === "recording") cancelDictation();
  }, [call, dictationPhase, cancelDictation]);

  return { call, canCall: prepared !== null };
}
