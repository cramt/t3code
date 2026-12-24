import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ServerVoiceDefaults,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts/settings";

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

/**
 * The server that reads a thread's replies aloud: the thread's own when it declares a reply voice,
 * else the one that declares for every device (lowest environment id, like dictation), else the
 * thread's own with its default voice.
 */
export function replyEnvironment(
  threadEnvironmentId: EnvironmentId,
  environments: ReadonlyArray<Environment>,
): EnvironmentId {
  const declares = (environment: Environment) => Boolean(environment.voice?.replies);
  const own = environments.find((environment) => environment.environmentId === threadEnvironmentId);
  if (own && declares(own)) return threadEnvironmentId;
  const declaring = environments
    .filter(declares)
    .map((environment) => environment.environmentId)
    .sort((a, b) => a.localeCompare(b));
  return declaring[0] ?? threadEnvironmentId;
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
