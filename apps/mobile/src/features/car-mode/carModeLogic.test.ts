import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  EnvironmentId,
  MessageId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";
import { carAttention, carMessageText, planCarReply, speakableText } from "./carModeLogic";

const at = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const shell = (input: Partial<OrchestrationV2ThreadShell> = {}) =>
  presentThreadShell(EnvironmentId.make("environment"), makeRawThreadShell(input));
const assistantSaid = (text: string) => ({
  latestVisibleMessage: {
    id: MessageId.make("message"),
    role: "assistant" as const,
    text,
    updatedAt: at,
  },
});
const request = (kind: "user_input" | "command") => ({
  pendingRuntimeRequest: { id: RuntimeRequestId.make(`request-${kind}`), kind, createdAt: at },
});
const finished = { latestRunId: RunId.make("run-1"), status: "completed" as const };

const approval = (overrides: Partial<ThreadPendingApproval> = {}): ThreadPendingApproval => ({
  requestId: RuntimeRequestId.make("approval"),
  requestKind: "command",
  createdAt: "2026-01-01T00:00:00.000Z",
  responseCapability: "live",
  ...overrides,
});
const question = (
  options: ReadonlyArray<{ label: string; value?: string }>,
  allowCustomAnswer = true,
): ThreadPendingUserInput => ({
  requestId: RuntimeRequestId.make("input"),
  createdAt: "2026-01-01T00:00:00.000Z",
  responseCapability: "live",
  dismissible: true,
  questions: [
    {
      id: "q1",
      header: "Deploy",
      question: "Which environment?",
      options: options.map((option) => ({ ...option, description: option.label })),
      multiSelect: false,
      allowCustomAnswer,
    },
  ],
});
const requests = (input: Partial<PendingThreadRequests>): PendingThreadRequests => ({
  approvals: [],
  userInputs: [],
  ...input,
});

describe("carAttention", () => {
  it("announces a finished run once per run", () => {
    expect(carAttention(shell(finished))).toEqual({ kind: "finished", key: "run:run-1" });
    expect(carAttention(shell({ ...finished, latestRunId: RunId.make("run-2") }))?.key).toBe(
      "run:run-2",
    );
  });

  it("stays quiet while the agent works, after a stop, and for progress wakes", () => {
    expect(carAttention(shell({ ...finished, status: "running" }))).toBeNull();
    expect(carAttention(shell({ ...finished, status: "interrupted" }))).toBeNull();
    expect(carAttention(shell({ ...finished, latestRunBackgroundWake: true }))).toBeNull();
    expect(carAttention(shell())).toBeNull();
  });

  it("keys approvals and questions on the request, even mid-run", () => {
    expect(carAttention(shell({ ...finished, status: "waiting", ...request("command") }))).toEqual({
      kind: "approval",
      key: "request:request-command",
    });
    expect(carAttention(shell({ status: "waiting", ...request("user_input") }))?.kind).toBe(
      "input",
    );
  });

  it("leaves subagents and archived threads to their listed parent", () => {
    const parent = ThreadId.make("parent");
    const lineage = {
      rootThreadId: parent,
      parentThreadId: parent,
      relationshipToParent: "subagent" as const,
    };
    expect(carAttention(shell({ ...finished, lineage }))).toBeNull();
    expect(carAttention(shell({ ...finished, archivedAt: at }))).toBeNull();
  });
});

describe("speakableText", () => {
  it("drops code and markdown marks a voice would read out", () => {
    expect(
      speakableText(
        "## Done\n\nI fixed **the bug** in `auth.ts`. See [the PR](https://x.test/1).\n\n```ts\nconst a = 1;\n```\n- tests pass",
      ),
    ).toBe("Done I fixed the bug in auth.ts. See the PR. tests pass");
  });

  it("cuts long text at a sentence end", () => {
    const text = "This is a sentence. ".repeat(40);
    const spoken = speakableText(text, 100);
    expect(spoken.length).toBeLessThanOrEqual(100);
    expect(spoken.endsWith(".")).toBe(true);
  });
});

describe("carMessageText", () => {
  it("reads the agent's last message for a finished turn", () => {
    const thread = shell({ ...finished, ...assistantSaid("All **green**.") });
    expect(carMessageText({ kind: "finished", key: "k" }, thread, null)).toBe("All green.");
  });

  it("reads the question and its options", () => {
    const thread = shell({ status: "waiting", ...request("user_input") });
    const pending = requests({ userInputs: [question([{ label: "Staging" }, { label: "Prod" }])] });
    expect(carMessageText({ kind: "input", key: "k" }, thread, pending)).toBe(
      "Which environment? Options: Staging, Prod.",
    );
  });

  it("names what an approval would run and how to answer", () => {
    const thread = shell({ status: "waiting", ...request("command") });
    const pending = requests({ approvals: [approval({ detail: "git push origin main" })] });
    expect(carMessageText({ kind: "approval", key: "k" }, thread, pending)).toBe(
      "Needs approval: git push origin main Say yes to approve, or say what to do instead.",
    );
  });
});

describe("planCarReply", () => {
  it("sends a plain follow-up when nothing is pending", () => {
    expect(planCarReply("also update the docs", requests({}))).toEqual({ type: "message" });
  });

  it("approves on yes and redirects on anything else", () => {
    const pending = requests({ approvals: [approval()] });
    expect(planCarReply("Yes.", pending)).toEqual({ type: "approve", requestId: "approval" });
    expect(planCarReply("yes but only on staging", pending).type).toBe("decline-then-message");
    expect(
      planCarReply(
        "no, push to a branch",
        requests({ approvals: [approval({ supportsFeedback: true })] }),
      ),
    ).toEqual({ type: "approval-feedback", requestId: "approval" });
  });

  it("answers a single question by option label or in the user's words", () => {
    const pending = requests({ userInputs: [question([{ label: "Staging", value: "stg" }])] });
    expect(planCarReply("staging", pending)).toEqual({
      type: "answer",
      requestId: "input",
      answers: { q1: "stg" },
    });
    expect(planCarReply("the new cluster", pending)).toEqual({
      type: "answer",
      requestId: "input",
      answers: { q1: "the new cluster" },
    });
  });

  it("falls back to a message when the spoken words cannot answer the question", () => {
    const pending = requests({ userInputs: [question([{ label: "Staging" }], false)] });
    expect(planCarReply("the new cluster", pending)).toEqual({ type: "message" });
  });
});
