import { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { createSpokenRunTracker, finalReply } from "./spokenReplies.logic";

const run = (id: string, status: "running" | "completed" | "failed") => ({
  runId: RunId.make(id),
  status,
});

describe("createSpokenRunTracker", () => {
  it("never reads the reply that was already there when the thread opened", () => {
    const observe = createSpokenRunTracker();
    expect(observe(run("a", "completed"), true)).toBeNull();
    expect(observe(run("a", "completed"), true)).toBeNull();
  });

  it("reads each completed run once, and only completed runs", () => {
    const observe = createSpokenRunTracker();
    observe(null, true);
    expect(observe(run("a", "running"), true)).toBeNull();
    expect(observe(run("a", "completed"), true)).toBe("a");
    expect(observe(run("a", "completed"), true)).toBeNull();
    expect(observe(run("b", "failed"), true)).toBeNull();
  });

  it("consumes runs that finish while auto-speak is off", () => {
    const observe = createSpokenRunTracker();
    observe(null, false);
    expect(observe(run("a", "completed"), false)).toBeNull();
    expect(observe(run("a", "completed"), true)).toBeNull();
  });
});

describe("finalReply", () => {
  it("picks the run's last assistant message, not its narration", () => {
    const message = (id: string, role: string, runId: string) => ({
      id: MessageId.make(id),
      role,
      runId: RunId.make(runId),
      text: id,
    });
    const messages = [
      message("narration", "assistant", "a"),
      message("answer", "assistant", "a"),
      message("next", "user", "a"),
      message("other", "assistant", "b"),
    ];
    expect(finalReply(messages, RunId.make("a"))?.text).toBe("answer");
    expect(finalReply(messages, RunId.make("c"))).toBeNull();
  });
});
