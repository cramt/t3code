import { it } from "@effect/vitest";
import { splitReadAloudSpans } from "@t3tools/shared/read-aloud";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";
import * as ServerSettings from "../serverSettings.ts";
import * as KokoroSpeech from "./kokoro.ts";

const RATE = 24_000;

/** A 16-bit mono WAV of `seconds` of a quiet tone, shaped like the Kokoro server's answer. */
function wav(seconds: number) {
  const samples = Math.round(RATE * seconds);
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) =>
    [...text].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index++)
    view.setInt16(44 + index * 2, Math.round(Math.sin(index / 10) * 2000), true);
  return bytes;
}

const services = (kokoro: string) =>
  KokoroSpeech.layer.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest({ speechSynthesisEndpoints: { kokoro } }),
    ),
  );

const request = { text: "Done. It works.", model: "kokoro", voice: "af_sky", speed: 1.25 };

const read = (upstream: typeof fetch, text = request.text) =>
  KokoroSpeech.KokoroSpeech.use((kokoro) =>
    Effect.succeed(kokoro.stream({ ...request, language: "en", text })),
  ).pipe(Effect.flatMap(Stream.runCollect), Effect.provideService(FetchHttpClient.Fetch, upstream));

it.effect("reads text with the owner's Kokoro server as MP3 and the PCM words are timed from", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(
      async () => new Response(wav(0.5), { headers: { "content-type": "audio/wav" } }),
    );
    const parts = yield* read(upstream);
    const [url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:8880/v1/audio/speech");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({
      input: "Done. It works.",
      voice: "af_sky",
      speed: 1.25,
    });
    const pcm = parts.filter((part) => !(part instanceof Uint8Array) && "pcm" in part);
    expect(pcm).toMatchObject([{ rate: RATE, startSeconds: 0, span: { start: 0, end: 15 } }]);
    const mp3 = parts.filter((part): part is Uint8Array => part instanceof Uint8Array);
    // An MP3 frame header: eleven sync bits.
    expect(mp3[0]?.[0]).toBe(0xff);
  }).pipe(Effect.provide(services("http://127.0.0.1:8880/"))),
);

it.effect("reads a long reply in pieces, each placed after the audio before it", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () => new Response(wav(0.5)));
    const sentence = "This sentence is about fifty characters long, yes. ";
    const text = sentence.repeat(30).trim();
    const parts = yield* read(upstream, text);
    const pcm = parts.flatMap((part) =>
      !(part instanceof Uint8Array) && "pcm" in part ? [part] : [],
    );
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(pcm.map((part) => part.span.start)).toEqual(
      splitReadAloudSpans(text, 1000).map((span) => span.start),
    );
    expect(pcm[1]!.startSeconds).toBeGreaterThanOrEqual(0.5);
  }).pipe(Effect.provide(services("http://127.0.0.1:8880"))),
);

it.effect("fails as unavailable when the Kokoro server refuses or can't be reached", () =>
  Effect.gen(function* () {
    const refused = vi.fn<typeof fetch>(async () =>
      Response.json({ error: "unknown voice" }, { status: 400 }),
    );
    const failed = yield* Effect.flip(read(refused));
    expect(failed).toMatchObject({ provider: "kokoro", reason: "unavailable" });
    expect(failed.message).toContain("Kokoro");
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(yield* Effect.flip(read(down))).toMatchObject({ reason: "unavailable" });
  }).pipe(Effect.provide(services("http://127.0.0.1:8880"))),
);

it.effect("offers no Kokoro and asks nobody when the server names no endpoint", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>();
    const catalog = yield* KokoroSpeech.KokoroSpeech.use((kokoro) => kokoro.catalog);
    expect(catalog.models).toEqual([]);
    expect(catalog.error).toBeDefined();
    expect(yield* Effect.flip(read(upstream))).toMatchObject({ reason: "unavailable" });
    expect(upstream).not.toHaveBeenCalled();
  }).pipe(Effect.provide(services(""))),
);
