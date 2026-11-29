import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settleAsyncResult, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Linking } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { runtime } from "../../lib/runtime";
import { requestAgentNotificationPermission } from "../agent-awareness/notificationPermissions";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { carModeNative } from "./carModeNative";
import { startCarMode, stopCarMode } from "./carModeRuntime";

function subscribeRunning(onChange: () => void): () => void {
  const subscription = carModeNative?.addListener("onRunningChange", onChange);
  return () => subscription?.remove();
}

function readRunning(): boolean {
  return carModeNative?.isRunning() ?? false;
}

/** Renders nothing where the native module is missing: iOS, and Android builds without it. */
export function CarModeSettingsSection() {
  const gt = useGT();
  const running = useSyncExternalStore(subscribeRunning, readRunning, () => false);
  if (carModeNative === null) return null;

  const turnOn = async () => {
    const permission = await settleAsyncResult(() =>
      runtime.runPromiseExit(requestAgentNotificationPermission),
    );
    if (permission._tag === "Failure") {
      const error = squashAtomCommandFailure(permission);
      Dialog.alert(
        gt("Car mode unavailable"),
        error instanceof Error
          ? (errorDisplayMessage(error, m) ?? error.message)
          : gt("Could not request notification permission."),
      );
      return;
    }
    if (permission.value.type !== "granted") {
      Dialog.alert(
        gt("Notification permission needed"),
        gt("{product} reads agent updates from notifications. Enable them in system Settings.", {
          product: "Android Auto",
        }),
        [
          { text: gt("Cancel"), style: "cancel" },
          { text: gt("Open Settings"), onPress: () => void Linking.openSettings() },
        ],
      );
      return;
    }
    startCarMode();
  };

  return (
    <SettingsSection title={gt("Car mode")}>
      <SettingsSwitchRow
        icon="text.bubble"
        label={gt("Use with {product}", { product: "Android Auto" })}
        subtitle={gt(
          "Keeps this app connected while you drive. {product} reads finished turns and questions aloud, and sends your spoken replies.",
          { product: "Android Auto" },
        )}
        value={running}
        onValueChange={(enabled) => (enabled ? void turnOn() : stopCarMode())}
      />
    </SettingsSection>
  );
}
