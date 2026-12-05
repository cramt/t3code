import { it } from "@effect/vitest";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";
import * as ServerSettings from "../serverSettings.ts";
import * as SpeechSynthesis from "./SpeechSynthesis.ts";

const backend = { provider: "kokoro", voice: "af_heart" } as const;

const services = (kokoro: string) =>
  SpeechSynthesis.layer.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest({ speechSynthesisEndpoints: { kokoro } }),
    ),
    Layer.provide(
      Layer.mock(SecretResolver.SecretResolver)({
        read: () => Effect.succeed([undefined]),
        label: () => Effect.succeed("Test"),
        invalidate: () => Effect.void,
      }),
    ),
  );

const speak = (text: string, upstream: typeof fetch) =>
  SpeechSynthesis.SpeechSynthesis.use((synthesis) => synthesis.speak({ backend, text })).pipe(
    Effect.provideService(FetchHttpClient.Fetch, upstream),
  );

it.effect("speaks a reply's prose with the server's own Kokoro and returns its WAV", () =>
  Effect.gen(function* () {
    const wav = Buffer.from("RIFF....WAVE");
    const upstream = vi.fn<typeof fetch>(
      async () => new Response(wav, { headers: { "content-type": "audio/wav" } }),
    );
    const reply = "Done.\n\n```sh\nrm -rf node_modules\n```";
    expect(Buffer.from(yield* speak(reply, upstream)).equals(wav)).toBe(true);
    const [url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:8880/v1/audio/speech");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({ input: "Done.", voice: "af_heart" });
    expect(yield* Effect.flip(speak("```\nls\n```", upstream))).toMatchObject({
      reason: "nothing-to-say",
    });
    upstream.mockResolvedValueOnce(
      Response.json({ error: { message: "unknown voice" } }, { status: 400 }),
    );
    const failed = yield* Effect.flip(speak(reply, upstream));
    expect(failed).toMatchObject({ provider: "kokoro", reason: "unavailable" });
    expect(failed.message).toContain("Kokoro");
    upstream.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(yield* Effect.flip(speak(reply, upstream))).toMatchObject({ reason: "unavailable" });
  }).pipe(Effect.provide(services("http://127.0.0.1:8880/"))),
);

it.effect("fails without asking anyone when the server has no Kokoro endpoint", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>();
    const failed = yield* Effect.flip(speak("Done.", upstream));
    expect(failed).toMatchObject({ provider: "kokoro", reason: "not-configured" });
    expect(upstream).not.toHaveBeenCalled();
  }).pipe(Effect.provide(services(""))),
);
