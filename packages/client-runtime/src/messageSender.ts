import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { GUEST_NAME_MAX_LENGTH } from "@t3tools/contracts/guestShare";

// The name belongs to this device, not to an environment, so one source serves every
// connection. Each app registers where its "Your name" setting lives; startThreadTurn reads it.
let readSenderName: () => string | null | undefined = () => undefined;

export function normalizeMessageSenderName(name: string | null | undefined): string | undefined {
  // Collapse newlines too: the name lands inside a line the agent reads.
  const normalized = (name ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, GUEST_NAME_MAX_LENGTH)
    .trim();
  return normalized === "" ? undefined : normalized;
}

export function setMessageSenderNameSource(source: () => string | null | undefined): void {
  readSenderName = source;
}

export function withMessageSender(
  context: OrchestrationMessageContext | undefined,
): OrchestrationMessageContext | undefined {
  const name = normalizeMessageSenderName(readSenderName());
  if (name === undefined) return context;
  return { ...(context ?? { version: 1, records: [] }), sender: { name } };
}
