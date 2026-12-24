import type { CallPhase } from "@t3tools/client-runtime/call-mode";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { ComposerActionButton } from "../../components/ComposerToolbar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { endCall, startCall } from "./callModeStore";

/** Starts a hands-free call on this thread, or shows where the call is and hangs it up. */
export function ComposerCallControl(props: {
  readonly thread: ScopedThreadRef | null;
  readonly call: CallPhase | null;
  readonly available: boolean;
  readonly disabled: boolean;
  readonly size?: "regular" | "large";
}) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  const { thread, call } = props;
  if (call) {
    const status = {
      listening: gt`Listening`,
      sending: gt`Sending`,
      thinking: gt`Working`,
      speaking: gt`Speaking`,
    }[call.phase];
    return (
      <View className="shrink-0 flex-row items-center">
        <Text
          accessibilityLiveRegion="polite"
          className="px-1 text-muted-foreground text-xs"
          numberOfLines={1}
        >
          {status}
        </Text>
        <ComposerActionButton
          size={props.size}
          accessibilityLabel={gt`End call`}
          icon="phone.down.fill"
          variant="danger"
          onPress={endCall}
        />
      </View>
    );
  }
  if (!props.available || thread === null) return null;
  const iconSize = Math.round((props.size === "large" ? 24 : 20) * scale);
  return (
    <Pressable
      accessibilityLabel={gt`Start a voice call`}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
      disabled={props.disabled}
      onPress={() => startCall(thread)}
      style={{ opacity: props.disabled ? 0.4 : 1 }}
    >
      <SymbolView name="phone" size={iconSize} tintColorClassName="accent-icon" type="monochrome" />
    </Pressable>
  );
}
