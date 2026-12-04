import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClientRequest, type HttpClientResponse } from "effect/http";

/** Gemini's Interactions API serves both its transcribe and TTS models. */
export const GEMINI_INTERACTIONS_URL =
  "https://generativelanguage.googleapis.com/v1beta/interactions";

export const geminiAuth = (key: string) => HttpClientRequest.setHeader("x-goog-api-key", key);

// A clip with no speech in it comes back "completed" with no steps at all.
export const GeminiInteraction = Schema.Struct({
  steps: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        content: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              type: Schema.String,
              text: Schema.optionalKey(Schema.String),
              data: Schema.optionalKey(Schema.String),
            }),
          ),
        ),
      }),
    ),
  ),
});
export type GeminiInteraction = typeof GeminiInteraction.Type;

const outputs = (interaction: GeminiInteraction, type: "text" | "audio") =>
  (interaction.steps ?? [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content ?? [])
    .filter((content) => content.type === type);

export const geminiOutputText = (interaction: GeminiInteraction) =>
  outputs(interaction, "text")
    .map((content) => content.text ?? "")
    .join("");

/** Base64 WAV of the last audio part, as the API's own examples read it. */
export const geminiOutputAudio = (interaction: GeminiInteraction) =>
  outputs(interaction, "audio").findLast((content) => content.data)?.data ?? null;

export type GeminiFailure = "rejected-key" | "rate-limit" | "model-unavailable" | "unavailable";

// Google answers an unknown key with 400 API_KEY_INVALID, not 401.
export const geminiErrorReason = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.gen(function* () {
    if (response.status === 429) return "rate-limit" as const;
    if (response.status === 401 || response.status === 403) return "rejected-key" as const;
    if (response.status === 404) return "model-unavailable" as const;
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    if (body.includes("API_KEY_INVALID")) return "rejected-key" as const;
    return "unavailable" as const;
  }) satisfies Effect.Effect<GeminiFailure>;
