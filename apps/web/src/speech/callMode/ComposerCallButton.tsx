import type { CallPhase } from "@t3tools/client-runtime/call-mode";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import { PhoneIcon, PhoneOffIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { endCall, startCall } from "./callModeStore";

function CallStatus({ phase }: { phase: CallPhase["phase"] }) {
  switch (phase) {
    case "listening":
      return <T>Listening</T>;
    case "sending":
      return <T>Sending</T>;
    case "thinking":
      return <T>Working</T>;
    case "speaking":
      return <T>Speaking</T>;
  }
}

/** Starts a hands-free call on this thread, or shows where the call is and ends it. */
export function ComposerCallButton(props: {
  readonly thread: ScopedThreadRef | null;
  readonly call: CallPhase | null;
  /** Null when a call can start; otherwise why it can't. */
  readonly unavailableReason: string | null;
}) {
  const gt = useGT();
  const { thread, call } = props;
  if (call) {
    return (
      <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-background py-0.5 pr-0.5 pl-2.5 text-muted-foreground text-xs">
        <span role="status" aria-live="polite">
          <CallStatus phase={call.phase} />
        </span>
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="destructive"
              aria-label={gt`End call`}
              onClick={endCall}
            />
          }
          label={gt`End call`}
        >
          <PhoneOffIcon />
        </SharedTooltipTrigger>
      </div>
    );
  }
  const label = props.unavailableReason ?? gt`Start a voice call`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Start a voice call`}
          disabled={thread === null || props.unavailableReason !== null}
          onClick={() => thread && startCall(thread)}
          className="shrink-0"
        />
      }
      label={label}
    >
      <PhoneIcon />
    </SharedTooltipTrigger>
  );
}
