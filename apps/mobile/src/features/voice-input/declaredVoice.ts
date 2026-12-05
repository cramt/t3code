import { useAtomValue } from "@effect/atom-react";
import {
  declaredGrantId,
  declaredTranscription,
  replyEnvironment,
  shouldAdoptDeclared,
} from "@t3tools/client-runtime/voice-defaults";
import {
  defaultSpeechSynthesisBackend,
  spokenReplyProviders,
  type EnvironmentId,
  type VoiceTranscriptionDestination,
} from "@t3tools/contracts";
import { File, Paths } from "expo-file-system";
import { useEffect } from "react";

import { uuidv4 } from "../../lib/uuid";
import { environmentPresentations } from "../../state/presentation";
import { chooseVoiceDestination, voiceGrantAtom, voiceGrantReadyAtom } from "./voiceDestination";
import type { VoiceGrant } from "./voiceGrantStorage";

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

const sameDestination = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Dictation follows the destination a server's owner declared (`voice.transcription`) on a device
 * that hasn't chosen its own: the adopted grant is marked as declared, so a changed declaration
 * replaces it. Choosing "This device" opts this install out; any other choice made here stays.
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
  const grantKey = JSON.stringify(grant);
  const declaredKey = declared ? JSON.stringify(declared) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a server's declared default arrives with its config, after this device's saved choice has loaded
  useEffect(() => {
    // Keyed by value: both objects are rebuilt on every render.
    const current = JSON.parse(grantKey) as VoiceGrant | null;
    const target = declaredKey ? (JSON.parse(declaredKey) as VoiceTranscriptionDestination) : null;
    if (!ready || !target || !shouldAdoptDeclared(current, target, sameDestination)) return;
    if (current === null && declinedDeclaredVoice()) return;
    const provider = target.kind === "cloud" ? target.provider : undefined;
    const model = target.kind === "cloud" && "model" in target ? target.model : undefined;
    try {
      chooseVoiceDestination(target.environmentId, provider, model, declaredGrantId(uuidv4()));
    } catch {}
  }, [ready, grantKey, declaredKey]);
}

/**
 * Where a thread's replies are read aloud: the server `replyEnvironment` picks, in the voice it
 * declares, else its own Kokoro when it runs one, else Gemini's default.
 */
export function useReplyVoice(threadEnvironmentId: EnvironmentId | null) {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  if (!threadEnvironmentId) return null;
  const environmentId = replyEnvironment(
    threadEnvironmentId,
    [...presentations.entries()].map(([id, presentation]) => ({
      environmentId: id,
      voice: presentation.serverConfig?.settings?.voice,
    })),
  );
  const serverConfig = presentations.get(environmentId)?.serverConfig;
  return {
    environmentId,
    backend:
      serverConfig?.settings?.voice?.replies ??
      defaultSpeechSynthesisBackend(spokenReplyProviders(serverConfig?.environment.capabilities)),
  };
}
