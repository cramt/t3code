import { declaredTranscription } from "@t3tools/client-runtime/voice-defaults";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect } from "react";

import { useEnvironment, useEnvironments } from "../state/environments";
import { chooseAudioDestination, useAudioChoice } from "./voiceConsent";

/**
 * A device that has never chosen where dictation goes takes the one a server's owner declared
 * (`voice.transcription` in its settings), as a saved choice the person can change. "Off" and
 * every other choice made here stay as they are.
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
  const environmentId = declared?.environmentId ?? null;
  const provider = declared?.provider ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a server's declared default arrives with its config, after this device's own choice has loaded
  useEffect(() => {
    if (choice !== null || environmentId === null || provider === null) return;
    chooseAudioDestination({ kind: "cloud", environmentId, provider });
  }, [choice, environmentId, provider]);
}

/** The voice a server declares for replies read through it, or null when it leaves it to devices. */
export function useDeclaredReplyVoice(environmentId: EnvironmentId | null) {
  return useEnvironment(environmentId)?.serverConfig?.settings?.voice?.replies ?? null;
}
