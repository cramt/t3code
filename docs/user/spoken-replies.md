# Spoken replies

Hear the agent's answer instead of reading it. When a turn finishes, T3 Code can read the agent's final reply aloud, and every reply gets a speaker button to play or stop it on demand. Available on web and desktop.

## Set it up

1. Open **Settings → Voice → Spoken replies** and choose **Gemini** under the environment that should make the requests.
2. If that environment has no Gemini API key yet, paste one. A free key from [Google AI Studio](https://aistudio.google.com/apikey) works. The key is shared with [Gemini dictation](./voice-input.md), so if you already dictate with Gemini there is nothing to add. To use a [secret reference](./secrets.md) instead of a pasted key, set it from **Transcribe with → Gemini**.
3. Pick a model and a voice. **Gemini 3.8 Flash TTS** is the default and **Flash Lite** answers faster. Press the play button to preview the voice.
4. Leave **Read replies automatically** on to hear each reply as its turn finishes in the open thread, or turn it off and use the speaker button on a reply.

## What gets read

- Only the final assistant message of a turn, not tool output or the agent's narration along the way.
- Code blocks, tables, images, and URLs are skipped. Short inline code is read as a word, and links are read by their label.
- Replies longer than about 1,500 characters are cut at a sentence boundary, so a long answer becomes a short summary of its start rather than minutes of audio.
- Text is sent from your environment to Google for synthesis. Audio is played in your browser and not stored.

## Quota

Each reply is one request. Google doesn't publish the free tier's text-to-speech limits, but it allows roughly 10 requests a minute and 100 a day. When the quota runs out, T3 Code shows a "quota is used up" message instead of staying silent. Wait or use a paid key. Previewing a voice also counts as a request.

## Stop or turn off

- Press the stop button on the reply that's playing, or open another thread.
- Choose **Off** under **Read replies with** to hide the speaker buttons and stop reading entirely.

## Calls

Press the phone button next to the microphone to talk to a thread hands-free. T3 Code listens until you stop talking, sends what you said, waits for the agent's reply, reads it aloud, and listens again. Press it on a new-thread draft and your first sentence starts the thread.

- Press **✓** on the recording to send before the pause, **✕** to hang up, or the red phone button at any time.
- Calls use your dictation choice in **Settings → Voice** and the reply voice above (or the server's, see below). On Android, keep T3 Code open during a call.
- Each exchange costs one transcription and one reply request against your Gemini quota.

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

A device that has never chosen a dictation destination uses that server with Gemini, and replies through that server use the declared voice. Choosing anything else in **Settings → Voice** (including **This device** on mobile) keeps that device's own choice.
