import { useAtomValue } from "@effect/atom-react";
import { declaredTranscription } from "@t3tools/client-runtime/voice-defaults";
import type { EnvironmentId } from "@t3tools/contracts";
import { File, Paths } from "expo-file-system";
import { useEffect } from "react";

import { environmentPresentations } from "../../state/presentation";
import { chooseVoiceDestination, voiceGrantAtom, voiceGrantReadyAtom } from "./voiceDestination";

// Choosing "This device" saves no grant, the same as never choosing; this marks the difference.
const declinedMarker = () => new File(Paths.document, "voice-declared-default-declined");

export function rememberDeclaredVoiceDeclined(declined: boolean) {
  try {
    if (declined) declinedMarker().writeSync("1");
    else if (declinedMarker().exists) declinedMarker().delete();
  } catch {}
}

function declinedDeclaredVoice() {
  try {
    return declinedMarker().exists;
  } catch {
    return false;
  }
}

/**
 * A device that has never chosen where dictation goes takes the one a server's owner declared
 * (`voice.transcription` in its settings). Choosing "This device" opts out on this install.
 */
export function useAdoptDeclaredVoice() {
  const ready = useAtomValue(voiceGrantReadyAtom);
  const grant = useAtomValue(voiceGrantAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const declared = declaredTranscription(
    [...presentations.entries()].map(([environmentId, presentation]) => ({
      environmentId,
      voice: presentation.serverConfig?.settings?.voice,
    })),
  );
  const environmentId = declared?.environmentId ?? null;
  const provider = declared?.provider ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a server's declared default arrives with its config, after this device's saved choice has loaded
  useEffect(() => {
    if (!ready || grant !== null || environmentId === null || provider === null) return;
    if (declinedDeclaredVoice()) return;
    try {
      chooseVoiceDestination(environmentId, provider);
    } catch {}
  }, [ready, grant, environmentId, provider]);
}

/** The voice a server declares for replies read through it, or null when it leaves it to devices. */
export function useDeclaredReplyVoice(environmentId: EnvironmentId | null) {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return environmentId
    ? (presentations.get(environmentId)?.serverConfig?.settings?.voice?.replies ?? null)
    : null;
}
