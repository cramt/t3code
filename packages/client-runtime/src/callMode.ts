import type { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2RunStatus } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { scopedThreadKey } from "./environment/scoped.ts";

/**
 * Call mode: a hands-free loop over one thread. Listen until the person stops talking, send what
 * they said, wait for the run it started, read the reply aloud, listen again. Platforms own the
 * microphone, transcription and playback; this module owns when each step happens.
 */
export type CallPhase =
  | { readonly phase: "listening" }
  /** Speech ended; the transcript is being finished and sent. */
  | { readonly phase: "sending" }
  /** Sent. The reply is the first run to settle that isn't `afterRunId`. */
  | { readonly phase: "thinking"; readonly afterRunId: RunId | null }
  | { readonly phase: "speaking"; readonly messageId: MessageId };

export type CallEvent =
  | { readonly type: "speech-ended" }
  | { readonly type: "sent"; readonly afterRunId: RunId | null }
  /** The send didn't happen (empty transcript, transcription failed): listen again. */
  | { readonly type: "send-failed" }
  | {
      readonly type: "run-settled";
      readonly reply: { readonly messageId: MessageId; readonly text: string } | null;
    }
  | { readonly type: "spoken" };

export const CALL_START: CallPhase = { phase: "listening" };

/** Events that don't fit the current phase are stale (a late callback) and change nothing. */
export function nextCallPhase(state: CallPhase, event: CallEvent): CallPhase {
  switch (event.type) {
    case "speech-ended":
      return state.phase === "listening" ? { phase: "sending" } : state;
    case "sent":
      return state.phase === "sending"
        ? { phase: "thinking", afterRunId: event.afterRunId }
        : state;
    case "send-failed":
      return state.phase === "sending" ? CALL_START : state;
    case "run-settled":
      if (state.phase !== "thinking") return state;
      return event.reply && event.reply.text.trim()
        ? { phase: "speaking", messageId: event.reply.messageId }
        : CALL_START;
    case "spoken":
      return state.phase === "speaking" ? CALL_START : state;
  }
}

const SETTLED: ReadonlySet<OrchestrationV2RunStatus> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

/** The run a call is waiting on, once it has settled; null while it hasn't started or is running. */
export function settledCallRun(
  latest: { readonly runId: RunId; readonly status: OrchestrationV2RunStatus } | null,
  afterRunId: RunId | null,
): { readonly runId: RunId; readonly completed: boolean } | null {
  if (!latest || latest.runId === afterRunId || !SETTLED.has(latest.status)) return null;
  return { runId: latest.runId, completed: latest.status === "completed" };
}

export interface EndpointerOptions {
  /** Speech this long in total counts as an utterance; shorter blips (a cough, a click) don't. */
  readonly minSpeechMs?: number;
  /** Quiet this long after speech ends the utterance. */
  readonly endSilenceMs?: number;
  /** Ends a very long utterance so one turn can't record forever. */
  readonly maxUtteranceMs?: number;
}

const MIN_SPEECH_LEVEL = 0.08;
// Meter levels are √amplitude, so 1.6× is about 8 dB over the floor: speech held to a phone in a
// moving car clears it, road noise mostly doesn't. Tuned on synthetic car traces (2026-12-10).
const SPEECH_OVER_FLOOR = 1.6;
const FLOOR_FALL_MS = 150;
const FLOOR_RISE_MS = 8000;
// Mid-utterance the floor barely moves, or a long sentence would raise it into the speaker's voice.
const FLOOR_RISE_SPEAKING_MS = 20_000;
// An onset is voiced frames with gaps no longer than this; scattered noise spikes never add up.
const ONSET_GAP_MS = 100;

/**
 * Decides when someone has finished speaking from microphone levels (0–1, as the dictation meters
 * report them). The floor is a minimum tracker over every sample: it drops quickly into the
 * quiet between syllables and rises slowly under steady noise, so a car's hum becomes the floor
 * instead of reading as endless talking.
 */
export function createEndpointer(options: EndpointerOptions = {}) {
  const minSpeechMs = options.minSpeechMs ?? 250;
  const endSilenceMs = options.endSilenceMs ?? 1300;
  const maxUtteranceMs = options.maxUtteranceMs ?? 120_000;
  // Seeded from the first sample: a call opens the microphone before the person speaks.
  let floor: number | null = null;
  let onsetMs = 0;
  let onsetGapMs = 0;
  let silenceMs = 0;
  let startedAt: number | null = null;
  let last: number | null = null;

  return {
    push(level: number, now: number): "waiting" | "speaking" | "ended" {
      const elapsed = last === null ? 0 : Math.min(now - last, 500);
      last = now;
      floor ??= level;
      const voiced = level >= Math.max(MIN_SPEECH_LEVEL, floor * SPEECH_OVER_FLOOR);
      const tau =
        level < floor ? FLOOR_FALL_MS : startedAt === null ? FLOOR_RISE_MS : FLOOR_RISE_SPEAKING_MS;
      floor += (level - floor) * (1 - Math.exp(-elapsed / tau));
      if (startedAt === null) {
        if (voiced) {
          onsetMs += elapsed + onsetGapMs;
          onsetGapMs = 0;
        } else if ((onsetGapMs += elapsed) > ONSET_GAP_MS) {
          onsetMs = 0;
          onsetGapMs = 0;
        }
        if (onsetMs >= minSpeechMs) startedAt = now;
      } else if (voiced) silenceMs = 0;
      else silenceMs += elapsed;
      if (startedAt === null) return "waiting";
      return silenceMs >= endSilenceMs || now - startedAt >= maxUtteranceMs ? "ended" : "speaking";
    },
  };
}

/**
 * The one call an app is on, keyed by thread. It lives outside any composer because sending a
 * draft's first message swaps the draft screen for the new thread's, under the same thread id.
 */
export function createCallStore(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  /** Silences whatever the call was saying. */
  readonly onEnd: () => void;
}) {
  const atom = Atom.make<{ readonly key: string; readonly phase: CallPhase } | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel("call-mode"),
  );
  return {
    atom,
    start(thread: ScopedThreadRef) {
      input.onEnd();
      input.registry.set(atom, { key: scopedThreadKey(thread), phase: CALL_START });
    },
    end() {
      input.registry.set(atom, null);
      input.onEnd();
    },
    dispatch(thread: ScopedThreadRef, event: CallEvent) {
      const call = input.registry.get(atom);
      if (!call || call.key !== scopedThreadKey(thread)) return;
      const phase = nextCallPhase(call.phase, event);
      if (phase !== call.phase) input.registry.set(atom, { ...call, phase });
    },
    /** For `useAtomValue(atom, selector)`: this thread's phase, or null when it has no call. */
    phaseOn(thread: ScopedThreadRef | null) {
      const key = thread ? scopedThreadKey(thread) : null;
      return (call: { readonly key: string; readonly phase: CallPhase } | null) =>
        call && call.key === key ? call.phase : null;
    },
  };
}

/** A run's final assistant message; earlier ones are narration ("Let me check the tests"). */
export function finalRunReply<
  M extends { readonly role: string; readonly runId?: RunId | null | undefined },
>(messages: ReadonlyArray<M>, runId: RunId): M | null {
  return (
    messages.findLast((message) => message.role === "assistant" && message.runId === runId) ?? null
  );
}
