import { SPEECH_SYNTHESIS_MAX_TEXT } from "@t3tools/contracts/readAloud";
import type { SpeechSynthesisBackend } from "@t3tools/contracts/speechSynthesis";
import { readAloudText } from "@t3tools/shared/read-aloud";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { PreparedConnection } from "./connection/model.ts";
import { startSpeechSynthesis } from "./voice-input/index.ts";

/** A reply whose prose is empty once code and markup are left out. */
export class NothingToSay extends Schema.TaggedError<NothingToSay>()("NothingToSay", {}) {
  override get message() {
    return "This reply has nothing to read aloud.";
  }
}

/**
 * Starts reading an assistant reply's prose aloud with a spoken-reply backend, through read
 * aloud's synthesis provider of the same name. Resolves with the MP3 stream's URL, which plays
 * while the environment is still making it and needs no headers.
 */
export const startSpokenReply = Effect.fnUntraced(function* (
  prepared: PreparedConnection,
  backend: SpeechSynthesisBackend,
  markdown: string,
) {
  const text = readAloudText(markdown, true).slice(0, SPEECH_SYNTHESIS_MAX_TEXT).trim();
  if (!text) return yield* new NothingToSay();
  const { url } = yield* startSpeechSynthesis(prepared, backend.provider, {
    text,
    model: backend.provider,
    voice: backend.voice,
    speed: 1,
    // Kokoro's voices are English; the language only steers providers that detect one.
    language: "en",
  });
  return url;
});
