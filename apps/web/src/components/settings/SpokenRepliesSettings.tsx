import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { geminiIcon } from "@t3tools/client-runtime/provider-clients";
import { getCloudSpeechKeys, setCloudSpeechKey } from "@t3tools/client-runtime/voice-input";
import {
  AuthSettingsWriteScope,
  CloudSpeechApiKey,
  DEFAULT_KOKORO_BACKEND,
  DEFAULT_SPEECH_SYNTHESIS_BACKEND,
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  KOKORO_TTS_VOICES,
  spokenReplyProviders,
  type EnvironmentId,
  type GeminiTtsModel,
  type GeminiTtsVoice,
  type KokoroTtsVoice,
  type SpeechSynthesisBackend,
  type SpeechSynthesisProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, AsyncResult } from "effect/reactivity";
import { T, useGT, Var } from "gt-react";
import { CpuIcon, PlayIcon, SquareIcon, VolumeXIcon } from "lucide-react";
import { useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  inEnvironmentSpeechRuntime,
  runEnvironmentSpeech,
} from "../../speech/runEnvironmentSpeech";
import {
  speakReply,
  spokenReplyAtom,
  stopSpokenReply,
} from "../../speech/spokenReplies/spokenReplyPlayer";
import { useSpokenReplyVoice } from "../../speech/spokenReplies/useSpokenReplyVoice";
import { useDeclaredReplyVoice } from "../../speech/declaredVoice";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { ProviderPackageIcon } from "../chat/ProviderPackageIcon";
import { Button } from "../ui/button";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Switch } from "../ui/switch";
import { SecretInput } from "./SecretInput";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const OFF = "off";
/** Product names, shown untranslated. */
const GEMINI = "Gemini";
const KOKORO = "Kokoro";
const PROVIDER_NAMES: Record<SpeechSynthesisProvider, string> = { gemini: GEMINI, kokoro: KOKORO };
const MODEL_LABELS: Record<GeminiTtsModel, string> = {
  "gemini-3.8-flash-tts": "Gemini 3.8 Flash TTS",
  "gemini-3.8-flash-lite-tts": "Gemini 3.8 Flash Lite TTS",
};
const PREVIEW_KEY = "spoken-replies:preview";
const isApiKey = Schema.is(CloudSpeechApiKey);

function GeminiLogo() {
  return <ProviderPackageIcon icon={geminiIcon} aria-hidden className="size-4 shrink-0" />;
}

function ProviderLogo({ provider }: { provider: SpeechSynthesisProvider }) {
  return provider === "kokoro" ? (
    <CpuIcon aria-hidden className="size-4 shrink-0" />
  ) : (
    <GeminiLogo />
  );
}

/** `af_heart` → `Heart`: Kokoro's ids carry accent and gender in the prefix, shown apart. */
const kokoroVoiceName = (voice: KokoroTtsVoice) => voice.slice(3, 4).toUpperCase() + voice.slice(4);

const backendVoiceName = (backend: SpeechSynthesisBackend) =>
  backend.provider === "kokoro" ? kokoroVoiceName(backend.voice) : backend.voice;

// One select item per environment and backend it offers.
const choiceValue = (environmentId: EnvironmentId, provider: SpeechSynthesisProvider) =>
  `${environmentId}\n${provider}`;

// Per environment, not shared: key presence must be read fresh after saving one here.
function useGeminiKeyPresence(prepared: PreparedConnection | null) {
  const [current, setCurrent] = useState(() => ({
    prepared,
    atom: Atom.make(
      prepared ? inEnvironmentSpeechRuntime(getCloudSpeechKeys(prepared)) : Effect.succeed(null),
    ),
  }));
  if (current.prepared !== prepared)
    setCurrent({
      prepared,
      atom: Atom.make(
        prepared ? inEnvironmentSpeechRuntime(getCloudSpeechKeys(prepared)) : Effect.succeed(null),
      ),
    });
  const result = useAtomValue(current.atom);
  const refresh = useAtomRefresh(current.atom);
  const saved = AsyncResult.isSuccess(result) ? result.value?.gemini : undefined;
  return [saved, refresh] as const;
}

function GeminiKeyRow({ environmentId, label }: { environmentId: EnvironmentId; label: string }) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [saved, refresh] = useGeminiKeyPresence(prepared);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = draft.trim();
  const save = async () => {
    if (!prepared || !isApiKey(key) || busy) return;
    setBusy(true);
    setError("");
    try {
      await runEnvironmentSpeech(setCloudSpeechKey(prepared, "gemini", key));
      setDraft("");
      refresh();
    } catch {
      setError(gt`Couldn’t save the key. Check your connection and try again.`);
    }
    setBusy(false);
  };
  if (saved === undefined || saved) {
    return saved ? (
      <p className="mt-2 text-xs text-muted-foreground">
        <T>
          Uses the Gemini API key saved on <Var>{label}</Var>, shared with Gemini dictation.
        </T>
      </p>
    ) : null;
  }
  return (
    <form
      className="mt-3 grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="text-xs text-muted-foreground">
        {canManage ? (
          <T>
            <Var>{label}</Var> has no Gemini API key. Create a free one in Google AI Studio and
            paste it here. Anyone who can use <Var>{label}</Var> can spend its quota.
          </T>
        ) : (
          <T>
            Ask an administrator on <Var>{label}</Var> to add a Gemini API key.
          </T>
        )}
      </p>
      {canManage ? (
        <div className="flex gap-2">
          <SecretInput
            aria-label={gt`Gemini API key`}
            value={draft}
            disabled={busy}
            maxLength={4096}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={busy || !isApiKey(key)}>
            <T>Save</T>
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-xs text-destructive-foreground">{error}</p> : null}
    </form>
  );
}

function KokoroVoiceTraits({ voice }: { voice: KokoroTtsVoice }) {
  const gt = useGT();
  const { accent, gender } = KOKORO_TTS_VOICES[voice];
  const accentLabel = accent === "american" ? gt`American` : gt`British`;
  const genderLabel = gender === "female" ? gt`female` : gt`male`;
  return <>{gt`${{ accent: accentLabel }} · ${{ gender: genderLabel }}`}</>;
}

/** Settings → Voice → Spoken replies: which backend reads replies aloud, and when. */
export function SpokenRepliesSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const spoken = useClientSettings((settings) => settings.spokenReplies);
  const voice = useSpokenReplyVoice();
  const previewing = useAtomValue(spokenReplyAtom, (playing) => playing?.key === PREVIEW_KEY);
  const { environments } = useEnvironments();
  const capable = environments.flatMap((environment) => {
    const providers = spokenReplyProviders(environment.serverConfig?.environment.capabilities);
    return providers.length > 0 ? [{ environment, providers }] : [];
  });
  const choices = new Map(
    capable.flatMap(({ environment, providers }) =>
      providers.map((provider) => [
        choiceValue(environment.environmentId, provider),
        { environmentId: environment.environmentId, provider },
      ]),
    ),
  );
  const chosen = environments.find(
    (environment) => environment.environmentId === spoken?.environmentId,
  );
  const value = spoken ? choiceValue(spoken.environmentId, spoken.backend.provider) : OFF;
  const declared = useDeclaredReplyVoice(spoken?.environmentId ?? null);
  const declaringLabel = chosen?.label ?? gt`the server`;
  const backend = declared ?? spoken?.backend ?? DEFAULT_SPEECH_SYNTHESIS_BACKEND;
  const updateBackend = (next: SpeechSynthesisBackend) =>
    spoken && void updateClientSettings({ spokenReplies: { ...spoken, backend: next } });

  return (
    <SettingsSection id="voice-spoken-replies" title={gt`Spoken replies`}>
      <SettingsRow
        {...setting("spoken-replies")}
        title={gt`Read replies with`}
        description={gt`Hear the agent’s final reply of a turn. Code and links are skipped, and long replies are shortened. With Gemini, each reply is one request against the key’s quota.`}
        control={
          <Select
            value={value}
            onValueChange={(next) => {
              if (!next || next === value) return;
              const choice = choices.get(next);
              if (next !== OFF && !choice) return;
              stopSpokenReply();
              const previous = spoken?.backend;
              void updateClientSettings({
                spokenReplies: choice
                  ? {
                      environmentId: choice.environmentId,
                      backend:
                        previous?.provider === choice.provider
                          ? previous
                          : choice.provider === "kokoro"
                            ? DEFAULT_KOKORO_BACKEND
                            : DEFAULT_SPEECH_SYNTHESIS_BACKEND,
                      autoSpeak: spoken?.autoSpeak ?? true,
                    }
                  : null,
              });
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={gt`Read replies with`}
              className="min-w-0 @min-[32rem]/settings-row:w-auto"
            >
              <SelectValue>
                <span className="flex min-w-0 items-center gap-2">
                  {spoken ? (
                    <ProviderLogo provider={backend.provider} />
                  ) : (
                    <VolumeXIcon aria-hidden className="size-4" />
                  )}
                  <span className="truncate">
                    {spoken ? (
                      <>
                        {PROVIDER_NAMES[backend.provider]}
                        <span className="text-muted-foreground">
                          {" via "}
                          {chosen?.label ?? gt`unavailable environment`}
                        </span>
                      </>
                    ) : (
                      gt`Off`
                    )}
                  </span>
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value={OFF}>
                <span className="flex items-center gap-2">
                  <VolumeXIcon aria-hidden className="size-4" />
                  <T>Off</T>
                </span>
              </SelectItem>
              {capable.map(({ environment, providers }) => (
                <SelectGroup key={environment.environmentId}>
                  <SelectGroupLabel>
                    <T>
                      Via <Var>{environment.label}</Var>
                    </T>
                  </SelectGroupLabel>
                  {providers.map((provider) => (
                    <SelectItem
                      key={provider}
                      value={choiceValue(environment.environmentId, provider)}
                      aria-label={gt`${{ provider: PROVIDER_NAMES[provider] }} via ${{ environment: environment.label }}`}
                    >
                      <span className="flex items-center gap-2">
                        <ProviderLogo provider={provider} />
                        {PROVIDER_NAMES[provider]}
                        <span className="text-muted-foreground">
                          {provider === "kokoro"
                            ? gt({ context: "speech runs on the server" })`Local`
                            : gt({ context: "speech runs in a cloud service" })`Cloud`}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
              {spoken && !choices.has(value) ? (
                <SelectItem value={value}>
                  <T>Chosen environment (unavailable)</T>
                </SelectItem>
              ) : null}
            </SelectPopup>
          </Select>
        }
      >
        {spoken && chosen && backend.provider === "gemini" ? (
          <GeminiKeyRow environmentId={spoken.environmentId} label={chosen.label} />
        ) : null}
      </SettingsRow>
      {spoken ? (
        <>
          <SettingsRow
            {...setting("spoken-replies-voice")}
            title={gt`Reply voice`}
            description={
              declared
                ? gt`Set in ${{ environment: declaringLabel }}’s config.`
                : backend.provider === "kokoro"
                  ? gt`Kokoro runs on ${{ environment: declaringLabel }}, with no quota. Its voices speak English.`
                  : gt`Flash Lite answers faster; both share the free tier’s small daily allowance.`
            }
            control={
              <div className="flex flex-wrap items-center gap-1.5">
                {backend.provider === "kokoro" ? (
                  <Select
                    disabled={declared !== null}
                    value={backend.voice}
                    onValueChange={(next) =>
                      next && updateBackend({ provider: "kokoro", voice: next as KokoroTtsVoice })
                    }
                  >
                    <SelectTrigger size="sm" aria-label={gt`Voice`} className="w-auto">
                      <SelectValue>{kokoroVoiceName(backend.voice)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {(Object.keys(KOKORO_TTS_VOICES) as KokoroTtsVoice[]).map((name) => (
                        <SelectItem key={name} value={name}>
                          {kokoroVoiceName(name)}{" "}
                          <span className="text-muted-foreground">
                            · <KokoroVoiceTraits voice={name} />
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : (
                  <>
                    <Select
                      disabled={declared !== null}
                      value={backend.model}
                      onValueChange={(model) => model && updateBackend({ ...backend, model })}
                    >
                      <SelectTrigger size="sm" aria-label={gt`Voice model`} className="w-auto">
                        <SelectValue>{MODEL_LABELS[backend.model]}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="end" alignItemWithTrigger={false}>
                        {GEMINI_TTS_MODELS.map((model) => (
                          <SelectItem key={model} value={model}>
                            {MODEL_LABELS[model]}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                    <Select
                      disabled={declared !== null}
                      value={backend.voice}
                      onValueChange={(next) =>
                        next && updateBackend({ ...backend, voice: next as GeminiTtsVoice })
                      }
                    >
                      <SelectTrigger size="sm" aria-label={gt`Voice`} className="w-auto">
                        <SelectValue>{backend.voice}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="end" alignItemWithTrigger={false}>
                        {Object.entries(GEMINI_TTS_VOICES).map(([name, character]) => (
                          <SelectItem key={name} value={name}>
                            {name} <span className="text-muted-foreground">· {character}</span>
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </>
                )}
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  disabled={!voice}
                  aria-label={previewing ? gt`Stop preview` : gt`Preview voice`}
                  onClick={() =>
                    previewing
                      ? stopSpokenReply(PREVIEW_KEY)
                      : voice &&
                        void speakReply({
                          key: PREVIEW_KEY,
                          prepared: voice.prepared,
                          backend: voice.backend,
                          text: gt`Hi, I’m ${{ voice: backendVoiceName(backend) }}. The build passed and the fix is pushed.`,
                        })
                  }
                >
                  {previewing ? <SquareIcon /> : <PlayIcon />}
                </Button>
              </div>
            }
          />
          <SettingsRow
            {...setting("spoken-replies-auto")}
            title={gt`Read replies automatically`}
            description={gt`Read each reply aloud as its turn finishes in the open thread. Otherwise use the speaker button on a reply.`}
            control={
              <Switch
                aria-label={gt`Read replies automatically`}
                checked={spoken.autoSpeak}
                onCheckedChange={(autoSpeak) =>
                  void updateClientSettings({ spokenReplies: { ...spoken, autoSpeak } })
                }
              />
            }
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
