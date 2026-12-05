import type {
  EnvironmentId,
  ServerVoiceDefaults,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts";

type Environment = {
  readonly environmentId: EnvironmentId;
  /** The server's declared voice; absent on servers that predate it. */
  readonly voice: ServerVoiceDefaults | undefined;
};

/** Grants a device adopted from a declaration carry this prefix, so a new declaration replaces them. */
const DECLARED_GRANT_PREFIX = "declared:";

export const declaredGrantId = (uuid: string) => `${DECLARED_GRANT_PREFIX}${uuid}`;
const isDeclaredGrantId = (id: string) => id.startsWith(DECLARED_GRANT_PREFIX);

/**
 * Where a device that hasn't chosen a dictation destination sends audio: the server that declares
 * one, on its own model (`local`) or forwarded to a cloud provider. When several servers declare,
 * the lowest environment id wins, so every device picks the same one.
 */
export function declaredTranscription(
  environments: ReadonlyArray<Environment>,
): VoiceTranscriptionDestination | null {
  const declaring = environments
    .flatMap(({ environmentId, voice }) =>
      voice?.transcription ? [{ environmentId, transcription: voice.transcription }] : [],
    )
    .sort((a, b) => a.environmentId.localeCompare(b.environmentId));
  const first = declaring[0];
  if (!first) return null;
  return first.transcription === "local"
    ? { kind: "environment", environmentId: first.environmentId }
    : { kind: "cloud", environmentId: first.environmentId, provider: first.transcription };
}

/** Whether a device's saved grant should be replaced by the current declaration. */
export function shouldAdoptDeclared(
  grant: { readonly id: string; readonly destination: unknown } | null,
  declared: VoiceTranscriptionDestination,
  sameDestination: (a: unknown, b: VoiceTranscriptionDestination) => boolean,
): boolean {
  if (grant === null) return true;
  return isDeclaredGrantId(grant.id) && !sameDestination(grant.destination, declared);
}
