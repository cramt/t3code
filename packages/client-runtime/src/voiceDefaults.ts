import type { EnvironmentId, ServerVoiceDefaults } from "@t3tools/contracts";

type Environment = {
  readonly environmentId: EnvironmentId;
  /** The server's declared voice; absent on servers that predate it. */
  readonly voice: ServerVoiceDefaults | undefined;
};

/**
 * Where a device that hasn't chosen a dictation destination sends audio: the server that declares
 * one. When several do, the lowest environment id wins, so every device picks the same server.
 */
export function declaredTranscription(environments: ReadonlyArray<Environment>) {
  const declaring = environments
    .flatMap(({ environmentId, voice }) =>
      voice?.transcription ? [{ environmentId, provider: voice.transcription }] : [],
    )
    .sort((a, b) => a.environmentId.localeCompare(b.environmentId));
  return declaring[0] ?? null;
}
