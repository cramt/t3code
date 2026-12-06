# Spoken replies

Hear the agent's answer instead of reading it. When a turn finishes, T3 Code can read the agent's final reply aloud, and every reply gets a speaker button to play or stop it on demand. Available on web and desktop. Spoken replies read with [Kokoro](#kokoro-on-your-own-server) on a server that runs it.

## Set it up

1. Open **Settings → Voice → Spoken replies** and choose **Kokoro** under the environment that should read replies.
2. Pick a voice. Press the play button to preview it.
3. Leave **Read replies automatically** on to hear each reply as its turn finishes in the open thread, or turn it off and use the speaker button on a reply.

## What gets read

- Only the final assistant message of a turn, not tool output or the agent's narration along the way.
- Code blocks are skipped, and links are read by their label.
- Long replies are read whole, in pieces that play back to back. The text never leaves the server, and audio is played in your browser and not stored.

## Kokoro on your own server

A server whose owner runs the open [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) speech model next to it can read replies itself: no key, no quota, and nothing sent to a cloud. Its 28 voices speak English only, in American and British accents; text in other languages comes out mangled. The owner points the server at Kokoro's local address in its settings file:

```json
{ "speechSynthesisEndpoints": { "kokoro": "http://127.0.0.1:8880" } }
```

The server must answer `POST /v1/audio/speech` with `{ "input", "voice", "speed" }` and return a 16-bit WAV. **Kokoro** then shows up under that environment in **Read replies with**. When the server's Kokoro isn't running, the reply shows an error instead of being read.

## Stop or turn off

- Press the stop button on the reply that's playing, or open another thread.
- Choose **Off** under **Read replies with** to hide the speaker buttons and stop reading entirely.

## Calls

Press the phone button next to the microphone to talk to a thread hands-free. T3 Code listens until you stop talking, sends what you said, waits for the agent's reply, reads it aloud, and listens again. Press it on a new-thread draft and your first sentence starts the thread.

- Press **✓** on the recording to send before the pause, **✕** to hang up, or the red phone button at any time.
- Calls use your dictation choice in **Settings → Voice** and the reply voice above (or the server's, see below). With no voice chosen anywhere, a call uses the server's Kokoro. On Android, keep T3 Code open during a call.

## Set it up for every device

A server's owner can declare voice in its settings, so devices need no setup:

```json
{
  "voice": {
    "transcription": "local",
    "replies": { "provider": "kokoro", "voice": "af_heart" }
  }
}
```

`transcription` is `"local"` (the server's own speech model, see [Voice input](./voice-input.md)) or a cloud provider such as `"openai"`. A device that has never chosen a dictation destination uses that server that way, and follows the declaration if it changes later. Replies through that server use the declared voice, and so do calls on threads of servers that declare no reply voice of their own. Choosing anything else in **Settings → Voice** (including **This device** on mobile) keeps that device's own choice.
