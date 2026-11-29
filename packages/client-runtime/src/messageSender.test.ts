import { afterEach, describe, expect, it } from "@effect/vitest";

import {
  normalizeMessageSenderName,
  setMessageSenderNameSource,
  withMessageSender,
} from "./messageSender.ts";
import { resolveUserMessagePresentation } from "./userMessage.ts";

afterEach(() => setMessageSenderNameSource(() => undefined));

describe("message sender", () => {
  it.each([
    ["  Alex  ", "Alex"],
    ["Al\nex", "Al ex"],
    ["   ", undefined],
    [null, undefined],
    ["x".repeat(60), "x".repeat(40)],
  ])("normalizes %j to %j", (input, expected) => {
    expect(normalizeMessageSenderName(input)).toBe(expected);
  });

  it("leaves context alone without a name", () => {
    expect(withMessageSender(undefined)).toBeUndefined();
  });

  it("stamps the current name, creating context when there was none", () => {
    let name = "Alex";
    setMessageSenderNameSource(() => name);
    expect(withMessageSender(undefined)).toEqual({
      version: 1,
      records: [],
      sender: { name: "Alex" },
    });
    name = "Sam";
    expect(withMessageSender({ version: 1, records: [] })?.sender).toEqual({ name: "Sam" });
  });

  it("shows the sender on person-typed messages only", () => {
    const context = { version: 1, records: [], sender: { name: "Alex" } } as const;
    expect(
      resolveUserMessagePresentation({ role: "user", text: "Hi", createdBy: "user", context })
        .senderName,
    ).toBe("Alex");
    expect(
      resolveUserMessagePresentation({ role: "user", text: "Hi", createdBy: "agent", context })
        .senderName,
    ).toBeUndefined();
  });
});
