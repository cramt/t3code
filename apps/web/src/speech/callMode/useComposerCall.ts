import { useAtomValue } from "@effect/atom-react";
import { createEndpointer, settledCallRun } from "@t3tools/client-runtime/call-mode";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { replyEnvironment } from "@t3tools/client-runtime/voice-defaults";
import { deriveLatestThreadRun } from "@t3tools/client-runtime/state/thread-execution";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  DEFAULT_SPEECH_SYNTHESIS_BACKEND,
  spokenReplyProviders,
} from "@t3tools/contracts/speechSynthesis";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import { readFinalReply } from "../spokenReplies/readFinalReply";
import { speakReply } from "../spokenReplies/spokenReplyPlayer";
import { useSpokenReplyVoice } from "../spokenReplies/useSpokenReplyVoice";
import { useDeclaredReplyVoice } from "../declaredVoice";
import { playListenCue } from "./callCue";
import { dispatchCall, endCall, useCallPhase } from "./callModeStore";

const NO_THREAD = Atom.make(null).pipe(Atom.withLabel("call-mode:no-thread"));
const LEVEL_SAMPLE_MS = 100;
// The send's run should appear within seconds; past this the transcript was empty or the send failed.
const NO_RUN_GIVE_UP_MS = 20_000;

/**
 * The voice a call speaks with: the spoken-replies voice when one is set up, otherwise the server
 * `replyEnvironment` picks when it runs Kokoro, in the voice it declares or Kokoro's default.
 */
function useCallVoice(threadEnvironmentId: EnvironmentId | null) {
  const configured = useSpokenReplyVoice();
  const { environments } = useEnvironments();
  const environmentId = threadEnvironmentId
    ? replyEnvironment(
        threadEnvironmentId,
        environments.map((environment) => ({
          environmentId: environment.environmentId,
          voice: environment.serverConfig?.settings?.voice,
        })),
      )
    : null;
  const environment = useEnvironment(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const declared = useDeclaredReplyVoice(environmentId);
  if (configured) return { prepared: configured.prepared, backend: configured.backend };
  const providers = spokenReplyProviders(environment?.serverConfig?.environment.capabilities);
  return providers.length > 0 && canOperate && prepared
    ? { prepared, backend: declared ?? DEFAULT_SPEECH_SYNTHESIS_BACKEND }
    : null;
}

type Dictation = {
  readonly phase: string;
  readonly level: number;
  readonly start: () => Promise<void>;
  readonly cancel: () => void;
};

/**
 * Runs a call through this composer: dictation is the ear, the composer's own submit (which waits
 * for an in-flight transcript) is the mouth, and the thread's runs say when the agent has answered.
 */
export function useComposerCall(input: {
  readonly thread: ScopedThreadRef | null;
  readonly dictation: Dictation;
  readonly disabled: boolean;
  readonly submit: () => void;
}) {
  const { dictation, disabled } = input;
  // Effects below key on the thread; a ref object rebuilt each render must not restart them.
  const key = input.thread ? scopedThreadKey(input.thread) : null;
  const [stable, setStable] = useState({ key, thread: input.thread });
  if (stable.key !== key) setStable({ key, thread: input.thread });
  const thread = stable.thread;
  const call = useCallPhase(thread);
  const voice = useCallVoice(thread?.environmentId ?? null);
  const structure = useAtomValue(
    call && thread ? environmentThreadDetails.quietThreadAtom(thread) : NO_THREAD,
  );
  const latestRun = structure ? deriveLatestThreadRun(structure.projection) : null;
  const latestRunId = latestRun?.runId ?? null;
  const latestStatus = latestRun?.status ?? null;
  const readLevel = useStableCallback(() => dictation.level);
  const readLatestRunId = useStableCallback(() => latestRunId);
  const replyRef = useRef<string>("");
  const submit = useStableCallback(input.submit);
  const startDictation = useStableCallback(() => dictation.start());
  const cancelDictation = useStableCallback(() => dictation.cancel());
  const phase = call?.phase ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the microphone when the call hands the turn back to the person
  useEffect(() => {
    if (phase !== "listening" || disabled || dictation.phase !== "idle") return;
    playListenCue();
    void startDictation();
  }, [phase, disabled, dictation.phase, startDictation]);

  const lastDictationPhase = useRef(dictation.phase);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the person's own clicks on the dictation controls apart from the call's
  useEffect(() => {
    const previous = lastDictationPhase.current;
    lastDictationPhase.current = dictation.phase;
    if (!thread || !call) return;
    // The error stays in the composer; listening again would only repeat it.
    if (dictation.phase === "error") {
      endCall();
      return;
    }
    // The call marks itself sending before it submits, so a change here while still listening
    // came from the person: finishing sends now, discarding hangs up.
    if (call.phase !== "listening" || previous !== "recording") return;
    if (dictation.phase === "idle") endCall();
    else if (dictation.phase === "transcribing" || dictation.phase === "post-processing") {
      const afterRunId = readLatestRunId();
      dispatchCall(thread, { type: "speech-ended" });
      submit();
      dispatchCall(thread, { type: "sent", afterRunId });
    }
  }, [thread, call, dictation.phase, readLatestRunId, submit]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- samples the microphone level on a timer, since silence produces no level changes to render on
  useEffect(() => {
    if (!thread || phase !== "listening" || dictation.phase !== "recording") return;
    const endpointer = createEndpointer();
    const timer = setInterval(() => {
      if (endpointer.push(readLevel(), performance.now()) !== "ended") return;
      clearInterval(timer);
      const afterRunId = readLatestRunId();
      dispatchCall(thread, { type: "speech-ended" });
      submit();
      dispatchCall(thread, { type: "sent", afterRunId });
    }, LEVEL_SAMPLE_MS);
    return () => clearInterval(timer);
  }, [thread, phase, dictation.phase, submit, readLevel, readLatestRunId]);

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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the reply through the browser's audio output
  useEffect(() => {
    if (!thread || speakingId === null) return;
    if (!voice) {
      dispatchCall(thread, { type: "spoken" });
      return;
    }
    void speakReply({
      key: speakingId,
      prepared: voice.prepared,
      backend: voice.backend,
      text: replyRef.current,
    }).then(() => dispatchCall(thread, { type: "spoken" }));
    // The voice object is rebuilt each render; the reply is spoken once per message.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- see above
  }, [thread, speakingId]);

  const wasInCall = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hanging up mid-sentence drops that recording instead of sending it
  useEffect(() => {
    if (call) {
      wasInCall.current = true;
      return;
    }
    if (!wasInCall.current) return;
    wasInCall.current = false;
    if (dictation.phase === "recording") cancelDictation();
  }, [call, dictation.phase, cancelDictation]);

  return { call, voice };
}
