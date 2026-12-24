import {
  declaredGrantId,
  declaredTranscription,
  shouldAdoptDeclared,
} from "@t3tools/client-runtime/voice-defaults";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { VoiceTranscriptionDestination } from "@t3tools/contracts/settings";
import { useEffect } from "react";

import { randomUUID } from "../lib/utils";
import { useEnvironment, useEnvironments } from "../state/environments";
import { chooseAudioDestination, useAudioChoice } from "./voiceConsent";

const sameDestination = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Dictation follows the destination a server's owner declared (`voice.transcription`) on every
 * device that hasn't chosen its own: the adopted grant is marked as declared, so a changed
 * declaration replaces it. "Off" and anything chosen here stay as they are.
 */
export function useAdoptDeclaredVoice() {
  const choice = useAudioChoice();
  const { environments } = useEnvironments();
  const declared = declaredTranscription(
    environments.map((environment) => ({
      environmentId: environment.environmentId,
      voice: environment.serverConfig?.settings?.voice,
    })),
  );
  const choiceKey = JSON.stringify(choice);
  const declaredKey = declared ? JSON.stringify(declared) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a server's declared default arrives with its config, after this device's own choice has loaded
  useEffect(() => {
    // Keyed by value: both objects are rebuilt on every render.
    const current = JSON.parse(choiceKey) as ReturnType<typeof useAudioChoice>;
    const target = declaredKey ? (JSON.parse(declaredKey) as VoiceTranscriptionDestination) : null;
    if (!target || current === "off") return;
    if (!shouldAdoptDeclared(current, target, sameDestination)) return;
    chooseAudioDestination(target, declaredGrantId(randomUUID()));
  }, [choiceKey, declaredKey]);
}

/** The voice a server declares for replies read through it, or null when it leaves it to devices. */
export function useDeclaredReplyVoice(environmentId: EnvironmentId | null) {
  return useEnvironment(environmentId)?.serverConfig?.settings?.voice?.replies ?? null;
}
