import {
  CloudSpeechApiKey,
  isSecretReference,
  SpeechSynthesisError,
  type ServerSettingsError,
  type SpeechSynthesisBackend,
  type SpeechSynthesisRequest,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as ServerSettings from "../serverSettings.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import {
  GEMINI_INTERACTIONS_URL,
  geminiAuth,
  geminiErrorReason,
  GeminiInteraction,
  geminiOutputAudio,
} from "./gemini.ts";
import { kokoroSpeechRequest } from "./kokoro.ts";
import { speakableText } from "./speakableText.ts";

/**
 * Gemini's free tier counts every request, so a reply stays one short request. Kokoro runs on the
 * server with no quota and reads ~5000 characters in seconds; that is also its own input limit
 * (nixconf `modules/services/_kokoro/server.py` MAX_INPUT_CHARS).
 */
const SPOKEN_REPLY_MAX_CHARS = { gemini: 1500, kokoro: 5000 } as const satisfies Record<
  SpeechSynthesisBackend["provider"],
  number
>;

const isApiKey = Schema.is(CloudSpeechApiKey);
type Fail = (reason: SpeechSynthesisError["reason"]) => SpeechSynthesisError;

/** Reads assistant replies aloud with the TTS backend the client names, one request per reply. */
export class SpeechSynthesis extends Context.Service<
  SpeechSynthesis,
  {
    /** A WAV file of the reply's prose. */
    readonly speak: (
      request: SpeechSynthesisRequest,
    ) => Effect.Effect<Uint8Array, SpeechSynthesisError | ServerSettingsError>;
  }
>()("t3/speech/SpeechSynthesis") {}

export const layer = Layer.effect(
  SpeechSynthesis,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const resolver = yield* SecretResolver.SecretResolver;
    const http = yield* HttpClient.HttpClient;
    const send = (request: HttpClientRequest.HttpClientRequest, fail: Fail) =>
      http.execute(request).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.mapError(() => fail("unavailable")),
      );
    const speakGemini = Effect.fn("SpeechSynthesis.speakGemini")(function* (
      backend: Extract<SpeechSynthesisBackend, { provider: "gemini" }>,
      prose: string,
      fail: Fail,
    ) {
      // Transcription and spoken replies share the provider's key on this environment.
      const source = (yield* settings.getSettings).cloudSpeechCredentials.gemini;
      if (!source) return yield* fail("missing-key");
      if (isSecretReference(source)) yield* resolver.invalidate([source]);
      const key = yield* requireSettingsSecret(resolver, source).pipe(
        Effect.mapError(() => fail("unreadable-key")),
      );
      if (!isApiKey(key)) return yield* fail("unreadable-key");
      const request = HttpClientRequest.post(GEMINI_INTERACTIONS_URL).pipe(
        geminiAuth(key),
        HttpClientRequest.bodyJsonUnsafe({
          model: backend.model,
          input: [{ type: "user_input", content: [{ type: "text", text: prose }] }],
          response_format: { type: "audio" },
          generation_config: { speech_config: [{ voice: backend.voice }] },
        }),
      );
      const response = yield* send(request, fail);
      if (response.status < 200 || response.status >= 300)
        return yield* fail(yield* geminiErrorReason(response));
      const audio = geminiOutputAudio(
        yield* HttpClientResponse.schemaBodyJson(GeminiInteraction)(response).pipe(
          Effect.mapError(() => fail("unavailable")),
        ),
      );
      if (audio === null) return yield* fail("unavailable");
      return new Uint8Array(Buffer.from(audio, "base64"));
    });
    const speakKokoro = Effect.fn("SpeechSynthesis.speakKokoro")(function* (
      backend: Extract<SpeechSynthesisBackend, { provider: "kokoro" }>,
      prose: string,
      fail: Fail,
    ) {
      const endpoint = (yield* settings.getSettings).speechSynthesisEndpoints.kokoro;
      if (!endpoint) return yield* fail("not-configured");
      const response = yield* send(kokoroSpeechRequest(endpoint, prose, backend.voice), fail);
      if (response.status < 200 || response.status >= 300) return yield* fail("unavailable");
      return new Uint8Array(
        yield* response.arrayBuffer.pipe(Effect.mapError(() => fail("unavailable"))),
      );
    });
    const speak = Effect.fn("SpeechSynthesis.speak")(
      function* ({ backend, text }: SpeechSynthesisRequest) {
        const fail: Fail = (reason) =>
          new SpeechSynthesisError({ provider: backend.provider, reason });
        const prose = speakableText(text, SPOKEN_REPLY_MAX_CHARS[backend.provider]);
        if (!prose) return yield* fail("nothing-to-say");
        switch (backend.provider) {
          case "gemini":
            return yield* speakGemini(backend, prose, fail);
          case "kokoro":
            return yield* speakKokoro(backend, prose, fail);
        }
      },
      (effect, { backend }) =>
        effect.pipe(
          Effect.timeoutOrElse({
            duration: "2 minutes",
            orElse: () =>
              Effect.fail(
                new SpeechSynthesisError({ provider: backend.provider, reason: "unavailable" }),
              ),
          }),
        ),
    );
    return SpeechSynthesis.of({ speak });
  }),
);
