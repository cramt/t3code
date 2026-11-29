import { describe, expect, it } from "@effect/vitest";

import { withMessageSenderNote } from "./orchestrationV2.ts";

describe("withMessageSenderNote with a named sender", () => {
  const fromAlex = {
    createdBy: "user",
    creationSource: "web",
    context: { version: 1, records: [], sender: { name: "Alex" } },
  } as const;

  it.each([
    [fromAlex, "Hi", '[T3 Code: "Alex" sent this message. Several people share this chat.]\n\nHi'],
    [fromAlex, "/review staged", "/review staged"],
    [
      { ...fromAlex, createdBy: "agent", creationSource: "mcp" },
      "Hi",
      "[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]\n\nHi",
    ],
    [
      { createdBy: "user", creationSource: "web", context: { version: 1, records: [] } },
      "Hi",
      "Hi",
    ],
  ] as const)("labels %j's message %j for the provider", (message, text, expected) => {
    expect(withMessageSenderNote(message, text)).toBe(expected);
  });
});
