import { useAtomValue } from "@effect/atom-react";
import { deriveLatestThreadRun } from "@t3tools/client-runtime/state/thread-execution";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { environmentThreadDetails } from "../../state/threads";
import { createSpokenRunTracker } from "./spokenReplies.logic";
import { readFinalReply } from "./readFinalReply";
import { useCallOnThread } from "../callMode/callModeStore";
import { speakReply, stopSpokenReply } from "./spokenReplyPlayer";
import { useSpokenReplyVoice } from "./useSpokenReplyVoice";

const NO_THREAD = Atom.make(null).pipe(Atom.withLabel("spoken-replies:no-thread"));
/** Reads the open thread's final reply aloud each time one of its runs completes. */
export function SpokenRepliesAutoPlayer({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const voice = useSpokenReplyVoice();
  const inCall = useCallOnThread(threadRef);
  const structure = useAtomValue(
    voice && threadRef ? environmentThreadDetails.quietThreadAtom(threadRef) : NO_THREAD,
  );
  const run = structure ? deriveLatestThreadRun(structure.projection) : null;
  const runId = run?.runId ?? null;
  const runStatus = run?.status ?? null;
  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;
  const [tracker, setTracker] = useState(() => ({ threadKey, observe: createSpokenRunTracker() }));
  if (tracker.threadKey !== threadKey) setTracker({ threadKey, observe: createSpokenRunTracker() });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a run settles from a server push, and its reply plays through the browser's audio output
  useEffect(() => {
    if (!threadRef || !voice || tracker.threadKey !== threadKey || structure === null) return;
    const settled = tracker.observe(
      runId && runStatus ? { runId, status: runStatus } : null,
      // A call on this thread reads its own replies.
      voice.autoSpeak && !inCall,
    );
    if (settled === null) return;
    void readFinalReply(threadRef, settled).then((reply) => {
      if (reply?.text.trim())
        void speakReply({
          key: reply.id,
          prepared: voice.prepared,
          backend: voice.backend,
          text: reply.text,
        });
    });
  }, [threadRef, threadKey, voice, inCall, tracker, structure, runId, runStatus]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving a thread silences its reply
  useEffect(() => {
    if (threadKey === null) return;
    return () => stopSpokenReply();
  }, [threadKey]);
  return null;
}
