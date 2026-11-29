import { GUEST_NAME_MAX_LENGTH } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { DraftInput } from "../ui/draft-input";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function SenderNameSettingsRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("sender-name")}
      description={gt(
        "Shown on the messages you send, to the agent and to everyone else on the same server. Leave empty if you're the only one.",
      )}
      control={
        <DraftInput
          size="sm"
          className="w-full sm:w-48"
          value={settings.senderName}
          onCommit={(next) => updateSettings({ senderName: next.trim() })}
          maxLength={GUEST_NAME_MAX_LENGTH}
          placeholder={gt("No name")}
          aria-label={gt("Your name")}
        />
      }
    />
  );
}
