import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { EnvironmentId } from "./baseSchemas.ts";

/** Kokoro-82M's English voices: the prefix is accent (a American, b British) and gender. */
export const KOKORO_TTS_VOICES = {
  af_alloy: { accent: "american", gender: "female" },
  af_aoede: { accent: "american", gender: "female" },
  af_bella: { accent: "american", gender: "female" },
  af_heart: { accent: "american", gender: "female" },
  af_jessica: { accent: "american", gender: "female" },
  af_kore: { accent: "american", gender: "female" },
  af_nicole: { accent: "american", gender: "female" },
  af_nova: { accent: "american", gender: "female" },
  af_river: { accent: "american", gender: "female" },
  af_sarah: { accent: "american", gender: "female" },
  af_sky: { accent: "american", gender: "female" },
  am_adam: { accent: "american", gender: "male" },
  am_echo: { accent: "american", gender: "male" },
  am_eric: { accent: "american", gender: "male" },
  am_fenrir: { accent: "american", gender: "male" },
  am_liam: { accent: "american", gender: "male" },
  am_michael: { accent: "american", gender: "male" },
  am_onyx: { accent: "american", gender: "male" },
  am_puck: { accent: "american", gender: "male" },
  am_santa: { accent: "american", gender: "male" },
  bf_alice: { accent: "british", gender: "female" },
  bf_emma: { accent: "british", gender: "female" },
  bf_isabella: { accent: "british", gender: "female" },
  bf_lily: { accent: "british", gender: "female" },
  bm_daniel: { accent: "british", gender: "male" },
  bm_fable: { accent: "british", gender: "male" },
  bm_george: { accent: "british", gender: "male" },
  bm_lewis: { accent: "british", gender: "male" },
} as const satisfies Record<string, { accent: "american" | "british"; gender: "female" | "male" }>;
export type KokoroTtsVoice = keyof typeof KOKORO_TTS_VOICES;
export const KokoroTtsVoice = Schema.Literals(
  Object.keys(KOKORO_TTS_VOICES) as [KokoroTtsVoice, ...KokoroTtsVoice[]],
);

const KokoroBackend = Schema.Struct({
  provider: Schema.Literal("kokoro"),
  voice: KokoroTtsVoice,
});

export const DEFAULT_SPEECH_SYNTHESIS_BACKEND: typeof KokoroBackend.Type = {
  provider: "kokoro",
  voice: "af_heart",
};

/**
 * A text-to-speech backend and its choices. New backends join this union as their own members.
 * Gemini was one until the fork dropped it; a saved Gemini voice reads as Kokoro's default.
 */
export const SpeechSynthesisBackend = Schema.Union([
  KokoroBackend,
  Schema.Struct({ provider: Schema.Literal("gemini") }).pipe(
    Schema.decodeTo(
      KokoroBackend,
      SchemaTransformation.transform({
        decode: () => DEFAULT_SPEECH_SYNTHESIS_BACKEND,
        encode: () => ({ provider: "gemini" as const }),
      }),
    ),
  ),
]);
export type SpeechSynthesisBackend = typeof SpeechSynthesisBackend.Type;
/** Spoken-reply backends, each served through read aloud's synthesis provider of the same name. */
export const SpokenReplyProvider = Schema.Literals(["kokoro"]);
export type SpokenReplyProvider = typeof SpokenReplyProvider.Type;

/** What an environment can read replies aloud with. */
export const spokenReplyProviders = (
  capabilities:
    | { readonly spokenReplyProviders?: ReadonlyArray<SpokenReplyProvider> | undefined }
    | undefined,
): ReadonlyArray<SpokenReplyProvider> => capabilities?.spokenReplyProviders ?? [];

/**
 * Spoken replies on this device. Null is off: no speaker buttons and nothing read aloud. The
 * environment reads the text with the backend through its read-aloud synthesis.
 */
export const SpokenRepliesSettings = Schema.Struct({
  environmentId: EnvironmentId,
  backend: SpeechSynthesisBackend,
  /** Read each reply aloud as its run completes, not only on request. */
  autoSpeak: Schema.Boolean,
});
export type SpokenRepliesSettings = typeof SpokenRepliesSettings.Type;
