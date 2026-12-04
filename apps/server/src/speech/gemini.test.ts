import { it } from "@effect/vitest";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";
import * as ServerSettings from "../serverSettings.ts";
import * as CloudSpeech from "./CloudSpeech.ts";
import * as SpeechSynthesis from "./SpeechSynthesis.ts";

const INTERACTIONS = "https://generativelanguage.googleapis.com/v1beta/interactions";
const backend = { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" } as const;

const services = Layer.mergeAll(CloudSpeech.layer, SpeechSynthesis.layer).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(ServerSettings.ServerSettingsService.layerTest()),
  Layer.provide(
    Layer.mock(SecretResolver.SecretResolver)({
      read: () => Effect.succeed([undefined]),
      label: () => Effect.succeed("Test"),
      invalidate: () => Effect.void,
    }),
  ),
);

const jsonBody = (init: RequestInit | undefined) => JSON.parse(String(init?.body));
const googleError = (status: number, reason: string) =>
  new Response(JSON.stringify([{ error: { code: status, details: [{ reason }] } }]), { status });

it.effect("transcribes with Gemini as inline WAV with the key in x-goog-api-key", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () =>
      Response.json({
        steps: [{ type: "model_output", content: [{ type: "text", text: "ship it um" }] }],
      }),
    );
    const cloud = yield* CloudSpeech.CloudSpeech;
    const transcribe = () =>
      cloud
        .transcribe("gemini", new Uint8Array(new Float32Array([0, 0.5]).buffer), {
          ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
          speechLanguage: "en",
          speechCustomWords: [{ term: "T3 Code", aliases: [] }],
          speechRemoveFillerWords: true,
        })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect(yield* Effect.flip(transcribe())).toMatchObject({ reason: "missing-key" });
    yield* cloud.setKey("gemini", Redacted.make("gemini-key"));
    expect((yield* cloud.configured).gemini).toBe(true);
    expect(yield* transcribe()).toBe("ship it");
    const [url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe(INTERACTIONS);
    expect(init?.redirect).toBe("error");
    const headers = new Headers(init?.headers);
    expect(headers.get("x-goog-api-key")).toBe("gemini-key");
    expect(headers.get("authorization")).toBeNull();
    const body = jsonBody(init);
    expect(body.model).toBe("gemini-3.5-transcribe");
    expect(body.input[0]).toMatchObject({ type: "audio", mime_type: "audio/wav" });
    expect(Buffer.from(body.input[0].data, "base64").subarray(0, 4).toString()).toBe("RIFF");
    expect(body.generation_config.transcription_config).toEqual({
      language_codes: ["en"],
      custom_vocabulary: ["T3 Code"],
    });
    upstream.mockResolvedValueOnce(Response.json({ status: "completed" }));
    expect(yield* transcribe()).toBe("");
    upstream.mockResolvedValueOnce(googleError(400, "API_KEY_INVALID"));
    expect(yield* Effect.flip(transcribe())).toMatchObject({ reason: "rejected-key" });
    upstream.mockResolvedValueOnce(googleError(429, "RATE_LIMIT_EXCEEDED"));
    expect(yield* Effect.flip(transcribe())).toMatchObject({ reason: "rate-limit" });
  }).pipe(Effect.provide(services)),
);

it.effect("speaks a reply's prose once with Gemini and returns its WAV", () =>
  Effect.gen(function* () {
    const wav = Buffer.from("RIFF....WAVE");
    const upstream = vi.fn<typeof fetch>(async () =>
      Response.json({
        steps: [
          {
            type: "model_output",
            content: [{ type: "audio", mime_type: "audio/wav", data: wav.toString("base64") }],
          },
        ],
      }),
    );
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    const speak = (text: string) =>
      synthesis
        .speak({ backend, text })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    const reply = "Done.\n\n```sh\nrm -rf node_modules\n```";
    expect(yield* Effect.flip(speak(reply))).toMatchObject({ reason: "missing-key" });
    // The transcription key is the TTS key.
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({ cloudSpeechCredentials: { gemini: "gemini-key" } });
    expect(yield* Effect.flip(speak("```\nls\n```"))).toMatchObject({
      reason: "nothing-to-say",
    });
    expect(upstream).not.toHaveBeenCalled();
    expect(Buffer.from(yield* speak(reply)).equals(wav)).toBe(true);
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe(INTERACTIONS);
    expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("gemini-key");
    expect(jsonBody(init)).toEqual({
      model: "gemini-3.8-flash-tts",
      input: [{ type: "user_input", content: [{ type: "text", text: "Done." }] }],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: "Kore" }] },
    });
    upstream.mockResolvedValueOnce(googleError(429, "RESOURCE_EXHAUSTED"));
    const quota = yield* Effect.flip(speak(reply));
    expect(quota).toMatchObject({ reason: "rate-limit" });
    expect(quota.message).toContain("quota");
  }).pipe(Effect.provide(services)),
);
