import { useAtomValue } from "@effect/atom-react";
import { deriveLatestThreadRun } from "@t3tools/client-runtime/state/thread-execution";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadDetails } from "../../state/threads";
import { createSpokenRunTracker, finalReply } from "./spokenReplies.logic";
import { speakReply, stopSpokenReply } from "./spokenReplyPlayer";
import { useSpokenReplyVoice } from "./useSpokenReplyVoice";

const NO_THREAD = Atom.make(null).pipe(Atom.withLabel("spoken-replies:no-thread"));
// A run can settle a moment before its last streamed text lands.
const FINAL_TEXT_WAIT_MS = 4000;

type Reply = { readonly id: string; readonly text: string };

function readFinalReply(
  ref: ScopedThreadRef,
  runId: Parameters<typeof finalReply>[1],
): Promise<Reply | null> {
  const atom = environmentThreadDetails.threadAtom(ref);
  const read = () => {
    const thread = appAtomRegistry.get(atom);
    return thread ? finalReply(thread.projection.messages, runId) : null;
  };
  const now = read();
  if (now && !now.streaming) return Promise.resolve(now);
  return new Promise((resolve) => {
    const settle = (reply: Reply | null) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(reply);
    };
    const unsubscribe = appAtomRegistry.subscribe(atom, () => {
      const reply = read();
      if (reply && !reply.streaming) settle(reply);
    });
    const timer = setTimeout(() => settle(read()), FINAL_TEXT_WAIT_MS);
  });
}

/** Reads the open thread's final reply aloud each time one of its runs completes. */
export function SpokenRepliesAutoPlayer({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const voice = useSpokenReplyVoice();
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
      voice.autoSpeak,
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
  }, [threadRef, threadKey, voice, tracker, structure, runId, runStatus]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving a thread silences its reply
  useEffect(() => {
    if (threadKey === null) return;
    return () => stopSpokenReply();
  }, [threadKey]);
  return null;
}
