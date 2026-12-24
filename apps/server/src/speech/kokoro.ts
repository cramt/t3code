import {
  SpeechSynthesisError,
  type SpeechSynthesisCatalog,
  type SpeechSynthesisRequest,
} from "@t3tools/contracts/readAloud";
import type { ServerSettingsError } from "@t3tools/contracts/settings";
import { KOKORO_TTS_VOICES } from "@t3tools/contracts/speechSynthesis";
import { splitReadAloudSpans } from "@t3tools/shared/read-aloud";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerSettings from "../serverSettings.ts";
import type { SpeechSynthesisPart } from "./CloudSpeech.ts";
import {
  isEncodableFormat,
  MAX_SYNTHESIS_BYTES,
  pcm16Mono,
  streamingMp3Encoder,
  wavAudio,
} from "./synthesisAudio.ts";
import { mp3Duration } from "./synthesisTimings.ts";

// The Kokoro server (nixconf `modules/services/_kokoro/server.py`) reads at most 5,000 characters
// a request and answers once the whole WAV is made, so short pieces start playback sooner.
const KOKORO_TEXT_LIMIT = 1000;
const KOKORO_MODEL = "kokoro";
const isSynthesisError = Schema.is(SpeechSynthesisError);

/** The OpenAI-shaped speech route of the owner's Kokoro server; it answers with a 24 kHz mono WAV. */
const kokoroSpeechRequest = (
  endpoint: string,
  input: Pick<SpeechSynthesisRequest, "text" | "voice" | "speed">,
) =>
  HttpClientRequest.post(`${endpoint.replace(/\/+$/u, "")}/v1/audio/speech`).pipe(
    HttpClientRequest.bodyJsonUnsafe({
      input: input.text,
      voice: input.voice || "af_heart",
      speed: input.speed,
    }),
  );

const kokoroCatalog = (endpoint: string): SpeechSynthesisCatalog => ({
  defaultModel: KOKORO_MODEL,
  apiKeyProvider: null,
  supportsModelSelection: false,
  supportsVoiceSelection: true,
  speedAppliedByProvider: true,
  ...(endpoint ? {} : { error: "This server doesn’t run Kokoro." }),
  models: endpoint
    ? [{ id: KOKORO_MODEL, name: "Kokoro", voices: Object.keys(KOKORO_TTS_VOICES) }]
    : [],
});

/**
 * Fork: read aloud's `kokoro` provider, a Kokoro server the environment's owner names in
 * `speechSynthesisEndpoints.kokoro`. No key and no quota, so spoken replies and calls use it.
 */
export class KokoroSpeech extends Context.Service<
  KokoroSpeech,
  {
    readonly catalog: Effect.Effect<SpeechSynthesisCatalog>;
    readonly stream: (
      request: SpeechSynthesisRequest,
    ) => Stream.Stream<SpeechSynthesisPart, SpeechSynthesisError | ServerSettingsError>;
  }
>()("t3/speech/kokoro/KokoroSpeech") {}

const missing = new SpeechSynthesisError({ provider: "kokoro", reason: "unavailable" });

/** The service where it is provided, else one that has no Kokoro to offer. */
export const optional = Effect.serviceOption(KokoroSpeech).pipe(
  Effect.map((service) =>
    service._tag === "Some"
      ? service.value
      : KokoroSpeech.of({
          catalog: Effect.succeed(kokoroCatalog("")),
          stream: () => Stream.fail(missing),
        }),
  ),
);

export const layer = Layer.effect(
  KokoroSpeech,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const http = yield* HttpClient.HttpClient;
    const unavailable = (cause?: unknown) =>
      isSynthesisError(cause)
        ? cause
        : new SpeechSynthesisError({ provider: "kokoro", reason: "unavailable", cause });
    const endpoint = settings.getSettings.pipe(
      Effect.map((value) => value.speechSynthesisEndpoints.kokoro),
    );

    const catalog = endpoint.pipe(
      Effect.map(kokoroCatalog),
      Effect.orElseSucceed(() => kokoroCatalog("")),
    );

    // One whole WAV per piece, as MP3 and the mono PCM the word aligner times it from.
    const synthesizePiece = Effect.fn("KokoroSpeech.synthesizePiece")(
      function* (url: string, input: SpeechSynthesisRequest) {
        const response = yield* http
          .execute(kokoroSpeechRequest(url, input))
          .pipe(
            Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
            Effect.provideService(HttpClient.TracerPropagationEnabled, false),
            Effect.mapError(unavailable),
          );
        if (response.status < 200 || response.status >= 300) return yield* unavailable();
        const body = new Uint8Array(yield* response.arrayBuffer.pipe(Effect.mapError(unavailable)));
        if (body.byteLength > MAX_SYNTHESIS_BYTES) return yield* unavailable();
        const wav = yield* Effect.try({ try: () => wavAudio(body), catch: unavailable });
        if (!isEncodableFormat(wav.sampleRate, 1)) return yield* unavailable();
        const pcm = pcm16Mono(wav.samples, wav.channels);
        const encoder = yield* Effect.promise(() => streamingMp3Encoder(wav.sampleRate, 1));
        const pushed = encoder.push(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
        return { rate: wav.sampleRate, pcm: pushed.pcm, mp3: [pushed.mp3, encoder.flush()] };
      },
      (effect) =>
        effect.pipe(
          Effect.timeoutOrElse({ duration: "2 minutes", orElse: () => Effect.fail(unavailable()) }),
        ),
    );

    // Pieces play back to back as one stream, like the hosted providers'; the next is made
    // while this one plays.
    const stream = (request: SpeechSynthesisRequest) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const url = yield* endpoint;
          if (!url) return Stream.fail(unavailable());
          let elapsed = 0;
          return Stream.fromIterable(splitReadAloudSpans(request.text, KOKORO_TEXT_LIMIT)).pipe(
            Stream.mapEffect(
              (span) =>
                synthesizePiece(url, { ...request, text: span.text }).pipe(
                  Effect.map((piece) => ({ span, piece })),
                ),
              { concurrency: 2 },
            ),
            Stream.flatMap(({ span, piece }) => {
              const duration = mp3Duration();
              const mp3 = piece.mp3.filter((chunk) => chunk.length > 0);
              for (const chunk of mp3) duration.push(chunk);
              const parts: SpeechSynthesisPart[] = [
                {
                  pcm: piece.pcm,
                  rate: piece.rate,
                  startSeconds: elapsed,
                  span: { start: span.start, end: span.start + span.text.length },
                },
                ...mp3,
              ];
              elapsed += duration.seconds;
              return Stream.fromIterable(parts);
            }),
            Stream.withSpan("KokoroSpeech.stream"),
          );
        }),
      );

    return KokoroSpeech.of({ catalog, stream });
  }),
);
