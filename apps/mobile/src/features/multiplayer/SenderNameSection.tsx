import { useAtomValue } from "@effect/atom-react";
import { GUEST_NAME_MAX_LENGTH } from "@t3tools/contracts/guestShare";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";

export function SenderNameSection() {
  const gt = useGT();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const saved = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.senderName ?? "")
    : null;
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const next = draft.trim();
    setDraft(null);
    if (next !== saved) void savePreferences({ senderName: next });
  };

  return (
    <>
      <SettingsSection title={gt`Your name`}>
        <View className="px-4 py-3">
          <TextInput
            accessibilityLabel={gt`Your name`}
            placeholder={gt`No name`}
            autoCorrect={false}
            editable={saved !== null}
            maxLength={GUEST_NAME_MAX_LENGTH}
            value={draft ?? saved ?? ""}
            onChangeText={setDraft}
            onBlur={commit}
            onSubmitEditing={commit}
            returnKeyType="done"
            className="rounded-lg bg-background px-3 py-2 text-foreground"
          />
        </View>
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">
        <T>
          Shown on the messages you send, to the agent and to everyone else on the same server.
          Leave empty if you're the only one.
        </T>
      </Text>
    </>
  );
}
