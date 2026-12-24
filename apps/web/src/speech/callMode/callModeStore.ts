import { useAtomValue } from "@effect/atom-react";
import { createCallStore, type CallEvent, type CallPhase } from "@t3tools/client-runtime/call-mode";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { stopSpokenReply } from "../spokenReplies/spokenReplyPlayer";

const calls = createCallStore({ registry: appAtomRegistry, onEnd: () => stopSpokenReply() });

export const startCall = (thread: ScopedThreadRef) => calls.start(thread);
export const endCall = () => calls.end();
export const dispatchCall = (thread: ScopedThreadRef, event: CallEvent) =>
  calls.dispatch(thread, event);

/** This thread's call phase, or null when no call is on it. */
export function useCallPhase(thread: ScopedThreadRef | null): CallPhase | null {
  return useAtomValue(calls.atom, calls.phaseOn(thread));
}

export function useCallOnThread(thread: ScopedThreadRef | null): boolean {
  return useCallPhase(thread) !== null;
}
