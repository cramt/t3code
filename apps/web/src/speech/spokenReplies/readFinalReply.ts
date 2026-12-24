import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadDetails } from "../../state/threads";
import { finalReply } from "./spokenReplies.logic";

// A run can settle a moment before its last streamed text lands.
const FINAL_TEXT_WAIT_MS = 4000;

type Reply = { readonly id: MessageId; readonly text: string };

export function readFinalReply(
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
