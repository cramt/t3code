import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import {
  CALL_START,
  createEndpointer,
  nextCallPhase,
  settledCallRun,
  type CallPhase,
} from "./callMode.ts";
import {
  declaredGrantId,
  declaredTranscription,
  replyEnvironment,
  shouldAdoptDeclared,
} from "./voiceDefaults.ts";

const feed = (levels: ReadonlyArray<[level: number, ms: number]>) => {
  const endpointer = createEndpointer();
  let now = 0;
  const out: string[] = [];
  for (const [level, ms] of levels)
    for (let t = 0; t < ms; t += 50) out.push(endpointer.push(level, (now += 50)));
  return out;
};

describe("createEndpointer", () => {
  it("ends an utterance after speech and then sustained quiet", () => {
    const states = feed([
      [0.01, 500],
      [0.3, 1000],
      [0.01, 1500],
    ]);
    expect(states.slice(0, 10).every((s) => s === "waiting")).toBe(true);
    expect(states).toContain("speaking");
    expect(states.at(-1)).toBe("ended");
  });

  it("keeps listening through a pause shorter than the end silence", () => {
    const states = feed([
      [0.3, 800],
      [0.01, 800],
      [0.3, 800],
      [0.01, 600],
    ]);
    expect(states).not.toContain("ended");
  });

  it("ignores a short blip and steady background noise", () => {
    expect(
      feed([
        [0.05, 1000],
        [0.4, 100],
        [0.05, 3000],
      ]),
    ).not.toContain("ended");
  });

  it("raises the bar above a loud noise floor", () => {
    expect(feed([[0.1, 6000]])).not.toContain("ended");
  });

  // Road noise sits far above the fixed minimum; the floor has to learn it or speech never ends.
  const roadNoise = (ms: number) =>
    Array.from({ length: ms / 100 }, (_, i): [number, number] => [i % 2 ? 0.22 : 0.28, 100]);
  const speechOverRoad = (ms: number) =>
    Array.from({ length: ms / 100 }, (_, i): [number, number] => [
      i % 4 === 3 ? 0.27 : i % 2 ? 0.48 : 0.55,
      100,
    ]);

  it("ends an utterance spoken over road noise", () => {
    const states = feed([...roadNoise(1000), ...speechOverRoad(3000), ...roadNoise(3000)]);
    const speechEnd = (1000 + 3000) / 50;
    expect(states.slice(0, speechEnd)).not.toContain("ended");
    expect(states.at(-1)).toBe("ended");
  });

  it("ends an utterance that starts the moment the call listens", () => {
    expect(feed([...speechOverRoad(3000), ...roadNoise(3000)]).at(-1)).toBe("ended");
  });

  it("does not end on road noise alone", () => {
    expect(feed(roadNoise(15_000))).not.toContain("ended");
  });
});

describe("nextCallPhase", () => {
  const run = RunId.make("run-1");
  const message = MessageId.make("m-1");

  it("goes round listen → send → think → speak → listen", () => {
    let state: CallPhase = CALL_START;
    state = nextCallPhase(state, { type: "speech-ended" });
    expect(state).toEqual({ phase: "sending" });
    state = nextCallPhase(state, { type: "sent", afterRunId: run });
    expect(state).toEqual({ phase: "thinking", afterRunId: run });
    state = nextCallPhase(state, {
      type: "run-settled",
      reply: { messageId: message, text: "Done." },
    });
    expect(state).toEqual({ phase: "speaking", messageId: message });
    expect(nextCallPhase(state, { type: "spoken" })).toEqual(CALL_START);
  });

  it("listens again when a send fails or a run leaves nothing to say", () => {
    expect(nextCallPhase({ phase: "sending" }, { type: "send-failed" })).toEqual(CALL_START);
    expect(
      nextCallPhase({ phase: "thinking", afterRunId: null }, { type: "run-settled", reply: null }),
    ).toEqual(CALL_START);
  });

  it("ignores stale events", () => {
    expect(nextCallPhase(CALL_START, { type: "spoken" })).toBe(CALL_START);
    const speaking: CallPhase = { phase: "speaking", messageId: message };
    expect(nextCallPhase(speaking, { type: "speech-ended" })).toBe(speaking);
  });
});

describe("settledCallRun", () => {
  const before = RunId.make("before");
  const next = RunId.make("next");

  it("waits for a new run to settle", () => {
    expect(settledCallRun({ runId: before, status: "completed" }, before)).toBeNull();
    expect(settledCallRun({ runId: next, status: "running" }, before)).toBeNull();
    expect(settledCallRun({ runId: next, status: "completed" }, before)).toEqual({
      runId: next,
      completed: true,
    });
    expect(settledCallRun({ runId: next, status: "failed" }, null)).toEqual({
      runId: next,
      completed: false,
    });
  });
});

describe("declaredTranscription", () => {
  const env = (id: string, transcription: "local" | "openai" | null) => ({
    environmentId: EnvironmentId.make(id),
    voice: { transcription, replies: null },
  });

  it("picks the same declaring server on every device, and none when no server declares", () => {
    expect(declaredTranscription([env("b", "openai"), env("a", "local"), env("c", null)])).toEqual({
      kind: "environment",
      environmentId: "a",
    });
    expect(declaredTranscription([env("b", "openai")])).toEqual({
      kind: "cloud",
      environmentId: "b",
      provider: "openai",
    });
    expect(
      declaredTranscription([
        env("a", null),
        { environmentId: EnvironmentId.make("z"), voice: undefined },
      ]),
    ).toBeNull();
  });

  it("reads a thread's replies through its own server's voice, else the declaring server's", () => {
    const hub = EnvironmentId.make("hub");
    const plain = EnvironmentId.make("plain");
    const kokoro = { provider: "kokoro", voice: "af_heart" } as const;
    const envs = [
      { environmentId: plain, voice: { transcription: null, replies: null } },
      { environmentId: hub, voice: { transcription: "local", replies: kokoro } },
    ] as const;
    expect(replyEnvironment(plain, envs)).toBe(hub);
    expect(replyEnvironment(hub, envs)).toBe(hub);
    expect(replyEnvironment(plain, [envs[0]])).toBe(plain);
    expect(replyEnvironment(plain, [])).toBe(plain);
  });

  it("replaces only grants a declaration put there, and only when the declaration changed", () => {
    const local = { kind: "environment", environmentId: EnvironmentId.make("a") } as const;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    expect(shouldAdoptDeclared(null, local, same)).toBe(true);
    const cloud = { kind: "cloud", environmentId: "a", provider: "gemini" };
    expect(shouldAdoptDeclared({ id: declaredGrantId("x"), destination: cloud }, local, same)).toBe(
      true,
    );
    expect(shouldAdoptDeclared({ id: declaredGrantId("x"), destination: local }, local, same)).toBe(
      false,
    );
    expect(shouldAdoptDeclared({ id: "picked-by-hand", destination: cloud }, local, same)).toBe(
      false,
    );
  });
});
