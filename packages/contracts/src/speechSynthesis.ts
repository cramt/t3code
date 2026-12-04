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

/** A text-to-speech backend and its choices. New backends join this union as their own members. */
export const SpeechSynthesisBackend = Schema.Union([
  Schema.Struct({
    provider: Schema.Literal("gemini"),
    model: GeminiTtsModel,
    voice: GeminiTtsVoice,
  }),
]);
export type SpeechSynthesisBackend = typeof SpeechSynthesisBackend.Type;
export type SpeechSynthesisProvider = SpeechSynthesisBackend["provider"];

export const DEFAULT_SPEECH_SYNTHESIS_BACKEND: SpeechSynthesisBackend = {
  provider: "gemini",
  model: "gemini-3.8-flash-tts",
  voice: "Kore",
};

const SPEECH_SYNTHESIS_PROVIDER_NAMES = {
  gemini: "Google",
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
    provider: Schema.Literal("gemini"),
    reason: Schema.Literals([
      "missing-key",
      "unreadable-key",
      "rejected-key",
      "rate-limit",
      "model-unavailable",
      "nothing-to-say",
      "unavailable",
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
        return `${name} couldn’t read this reply aloud. Try again later.`;
    }
  }
}
