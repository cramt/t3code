import type { KokoroTtsVoice } from "@t3tools/contracts";
import { HttpClientRequest } from "effect/http";

/** The local Kokoro server's OpenAI-shaped speech route; it answers with a 24 kHz mono WAV. */
export const kokoroSpeechRequest = (endpoint: string, input: string, voice: KokoroTtsVoice) =>
  HttpClientRequest.post(`${endpoint.replace(/\/+$/u, "")}/v1/audio/speech`).pipe(
    HttpClientRequest.bodyJsonUnsafe({ input, voice }),
  );
