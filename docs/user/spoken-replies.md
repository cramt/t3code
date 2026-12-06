# Spoken replies

Hear the agent's answer instead of reading it. When a turn finishes, T3 Code can read the agent's final reply aloud, and every reply gets a speaker button to play or stop it on demand. Available on web and desktop.

## Set it up

1. Open **Settings → Voice → Spoken replies** and choose **Gemini** or, where the server runs it, **Kokoro** under the environment that should read replies. Kokoro needs no key; skip to step 3.
2. If that environment has no Gemini API key yet, paste one. A free key from [Google AI Studio](https://aistudio.google.com/apikey) works. The key is shared with [Gemini dictation](./voice-input.md), so if you already dictate with Gemini there is nothing to add. To use a [secret reference](./secrets.md) instead of a pasted key, set it from **Transcribe with → Gemini**.
3. Pick a voice (and, for Gemini, a model: **Gemini 3.8 Flash TTS** is the default and **Flash Lite** answers faster). Press the play button to preview the voice.
4. Leave **Read replies automatically** on to hear each reply as its turn finishes in the open thread, or turn it off and use the speaker button on a reply.

## What gets read

- Only the final assistant message of a turn, not tool output or the agent's narration along the way.
- Code blocks, tables, images, and URLs are skipped. Short inline code is read as a word, and links are read by their label.
- Long replies are cut at a sentence boundary: after about 1,500 characters with Gemini, to keep each reply one small request, and after about 5,000 (a few minutes of speech) with Kokoro.
- With Gemini, text is sent from your environment to Google for synthesis. With Kokoro it never leaves the server. Audio is played in your browser and not stored.

## Kokoro on your own server

A server whose owner runs the open [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) speech model next to it can read replies itself: no key, no quota, and nothing sent to a cloud. Its 28 voices speak English only, in American and British accents; text in other languages comes out mangled. The owner points the server at Kokoro's local address in its settings file:

```json
{ "speechSynthesisEndpoints": { "kokoro": "http://127.0.0.1:8880" } }
```

**Kokoro** then shows up under that environment in **Read replies with**. When the server's Kokoro isn't running, the reply shows an error instead of being read.

## Gemini quota

Each reply is one request, and previewing a voice counts as one too. Google's free tier is tight, and its limits apply to the key's whole Google Cloud project:

- **Spoken replies:** 3 a minute and 10 a day for each model (Flash and Flash Lite count separately).
- **Gemini dictation:** 3 recordings a minute and 25 a day.

Daily limits reset at midnight Pacific time. Your project's real limits and usage are at [ai.dev/rate-limit](https://ai.dev/rate-limit). When a quota runs out, T3 Code shows a "quota is used up" message instead of staying silent.

That's enough to try calls, not to use them every day. Turning on billing for the project raises the limits and costs little (Flash Lite is under a cent per minute of speech). On the free tier, Google may also use your audio and the replies it reads to improve its products; on a paid key it doesn't.

## Stop or turn off

- Press the stop button on the reply that's playing, or open another thread.
- Choose **Off** under **Read replies with** to hide the speaker buttons and stop reading entirely.

## Calls

Press the phone button next to the microphone to talk to a thread hands-free. T3 Code listens until you stop talking, sends what you said, waits for the agent's reply, reads it aloud, and listens again. Press it on a new-thread draft and your first sentence starts the thread.

- Press **✓** on the recording to send before the pause, **✕** to hang up, or the red phone button at any time.
- Calls use your dictation choice in **Settings → Voice** and the reply voice above (or the server's, see below). On Android, keep T3 Code open during a call.
- With Gemini, each exchange costs one transcription and one reply request against your quota. With no voice chosen anywhere, a call uses the server's Kokoro when it has one, else Gemini.

## Set it up for every device

A server's owner can declare voice in its settings, so devices need no setup:

```json
{
  "voice": {
    "transcription": "gemini",
    "replies": { "provider": "gemini", "model": "gemini-3.8-flash-tts", "voice": "Kore" }
  }
}
```

`transcription` is `"local"` (the server's own speech model, see [Voice input](./voice-input.md)) or a cloud provider such as `"gemini"`. A device that has never chosen a dictation destination uses that server that way, and follows the declaration if it changes later. Replies through that server use the declared voice, and so do calls on threads of servers that declare no reply voice of their own; `{ "provider": "kokoro", "voice": "af_heart" }` declares the server's own Kokoro. Choosing anything else in **Settings → Voice** (including **This device** on mobile) keeps that device's own choice.
