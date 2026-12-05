import * as Schema from "effect/Schema";
import { EnvironmentId } from "./baseSchemas.ts";

export const GEMINI_TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"] as const;
export const GeminiTtsModel = Schema.Literals(GEMINI_TTS_MODELS);
export type GeminiTtsModel = typeof GeminiTtsModel.Type;

/** Gemini's prebuilt voices and the one-word character Google gives each. */
export const GEMINI_TTS_VOICES = {
  Zephyr: "Bright",
  Puck: "Upbeat",
  Charon: "Informative",
  Kore: "Firm",
  Fenrir: "Excitable",
  Leda: "Youthful",
  Orus: "Firm",
  Aoede: "Breezy",
  Callirrhoe: "Easy-going",
  Autonoe: "Bright",
  Enceladus: "Breathy",
  Iapetus: "Clear",
  Umbriel: "Easy-going",
  Algieba: "Smooth",
  Despina: "Smooth",
  Erinome: "Clear",
  Algenib: "Gravelly",
  Rasalgethi: "Informative",
  Laomedeia: "Upbeat",
  Achernar: "Soft",
  Alnilam: "Firm",
  Schedar: "Even",
  Gacrux: "Mature",
  Pulcherrima: "Forward",
  Achird: "Friendly",
  Zubenelgenubi: "Casual",
  Vindemiatrix: "Gentle",
  Sadachbia: "Lively",
  Sadaltager: "Knowledgeable",
  Sulafat: "Warm",
} as const;
export type GeminiTtsVoice = keyof typeof GEMINI_TTS_VOICES;
export const GeminiTtsVoice = Schema.Literals(
  Object.keys(GEMINI_TTS_VOICES) as [GeminiTtsVoice, ...GeminiTtsVoice[]],
);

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

/** A text-to-speech backend and its choices. New backends join this union as their own members. */
export const SpeechSynthesisBackend = Schema.Union([
  Schema.Struct({
    provider: Schema.Literal("gemini"),
    model: GeminiTtsModel,
    voice: GeminiTtsVoice,
  }),
  /** Kokoro-82M on the server itself (`speechSynthesisEndpoints.kokoro`): no key, no quota. */
  Schema.Struct({
    provider: Schema.Literal("kokoro"),
    voice: KokoroTtsVoice,
  }),
]);
export type SpeechSynthesisBackend = typeof SpeechSynthesisBackend.Type;
export const SpeechSynthesisProvider = Schema.Literals(["gemini", "kokoro"]);
export type SpeechSynthesisProvider = typeof SpeechSynthesisProvider.Type;

export const DEFAULT_SPEECH_SYNTHESIS_BACKEND: SpeechSynthesisBackend = {
  provider: "gemini",
  model: "gemini-3.8-flash-tts",
  voice: "Kore",
};

export const DEFAULT_KOKORO_BACKEND: SpeechSynthesisBackend = {
  provider: "kokoro",
  voice: "af_heart",
};

/** What an environment can read replies aloud with; servers from before Kokoro only do Gemini. */
export const spokenReplyProviders = (
  capabilities:
    | {
        readonly spokenReplies?: boolean | undefined;
        readonly spokenReplyProviders?: ReadonlyArray<SpeechSynthesisProvider> | undefined;
      }
    | undefined,
): ReadonlyArray<SpeechSynthesisProvider> =>
  capabilities?.spokenReplyProviders ?? (capabilities?.spokenReplies ? ["gemini"] : []);

/** The voice to use where nobody chose one: the server's own Kokoro when it runs one, since it has no quota. */
export const defaultSpeechSynthesisBackend = (
  providers: ReadonlyArray<SpeechSynthesisProvider>,
): SpeechSynthesisBackend =>
  providers.includes("kokoro") ? DEFAULT_KOKORO_BACKEND : DEFAULT_SPEECH_SYNTHESIS_BACKEND;

const SPEECH_SYNTHESIS_PROVIDER_NAMES = {
  gemini: "Google",
  kokoro: "Kokoro",
} as const satisfies Record<SpeechSynthesisProvider, string>;

/**
 * Spoken replies on this device. Null is off: no speaker buttons and nothing read aloud. The
 * environment forwards text to the backend with the key it holds for that provider.
 */
export const SpokenRepliesSettings = Schema.Struct({
  environmentId: EnvironmentId,
  backend: SpeechSynthesisBackend,
  /** Read each reply aloud as its run completes, not only on request. */
  autoSpeak: Schema.Boolean,
});
export type SpokenRepliesSettings = typeof SpokenRepliesSettings.Type;

/** Generous for a request; the server trims what it sends to the backend far below this. */
const SPEECH_SYNTHESIS_MAX_INPUT_CHARS = 100_000;

export const SpeechSynthesisRequest = Schema.Struct({
  backend: SpeechSynthesisBackend,
  text: Schema.String.check(Schema.isMaxLength(SPEECH_SYNTHESIS_MAX_INPUT_CHARS)),
});
export type SpeechSynthesisRequest = typeof SpeechSynthesisRequest.Type;

export class SpeechSynthesisError extends Schema.TaggedError<SpeechSynthesisError>()(
  "SpeechSynthesisError",
  {
    provider: SpeechSynthesisProvider,
    reason: Schema.Literals([
      "missing-key",
      "unreadable-key",
      "rejected-key",
      "rate-limit",
      "model-unavailable",
      "nothing-to-say",
      "unavailable",
      /** The server has no endpoint for this local backend. */
      "not-configured",
    ]),
  },
  { httpApiStatus: 422 },
) {
  override get message() {
    const name = SPEECH_SYNTHESIS_PROVIDER_NAMES[this.provider];
    switch (this.reason) {
      case "missing-key":
        return `Add a ${name} Gemini API key in Settings → Voice to hear replies.`;
      case "unreadable-key":
        return `Couldn’t read the ${name} API key. Unlock the vault on the selected environment or update the key in Settings → Voice.`;
      case "rejected-key":
        return `${name} rejected this API key. Check it in Settings → Voice.`;
      case "rate-limit":
        return `${name} text-to-speech quota is used up. The free tier allows 3 replies a minute and 10 a day for each voice model. Try again later, or turn on billing for the key’s project.`;
      case "model-unavailable":
        return `This voice model isn’t available on ${name}. Choose another in Settings → Voice.`;
      case "nothing-to-say":
        return "This reply has nothing to read aloud.";
      case "unavailable":
        return this.provider === "kokoro"
          ? "Kokoro on this server isn’t running or couldn’t read this reply aloud. Try again later."
          : `${name} couldn’t read this reply aloud. Try again later.`;
      case "not-configured":
        return `This server doesn’t run ${name}. Choose another voice in Settings → Voice.`;
    }
  }
}
