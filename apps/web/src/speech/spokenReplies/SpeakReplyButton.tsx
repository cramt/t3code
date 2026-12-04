import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { LoaderIcon, SquareIcon, Volume2Icon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { speakReply, spokenReplyAtom, stopSpokenReply } from "./spokenReplyPlayer";
import { useSpokenReplyVoice } from "./useSpokenReplyVoice";

/** Reads one assistant message aloud, or stops it. Hidden until spoken replies are set up. */
export function SpeakReplyButton({ replyKey, text }: { replyKey: string; text: string }) {
  const gt = useGT();
  const voice = useSpokenReplyVoice();
  const phase = useAtomValue(spokenReplyAtom, (playing) =>
    playing?.key === replyKey ? playing.phase : null,
  );
  if (!voice || !text.trim()) return null;
  const label = phase === null ? gt`Read aloud` : gt`Stop reading`;
  const Icon = phase === null ? Volume2Icon : phase === "loading" ? LoaderIcon : SquareIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-label={label}
          aria-pressed={phase !== null}
          onClick={() =>
            phase === null
              ? void speakReply({
                  key: replyKey,
                  prepared: voice.prepared,
                  backend: voice.backend,
                  text,
                })
              : stopSpokenReply(replyKey)
          }
        />
      }
      label={label}
    >
      <Icon className={phase === "loading" ? "size-3 animate-spin" : "size-3"} />
    </SharedTooltipTrigger>
  );
}
