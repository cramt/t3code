import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_SPEECH_SYNTHESIS_BACKEND,
  KOKORO_TTS_VOICES,
  spokenReplyProviders,
  type KokoroTtsVoice,
  type SpeechSynthesisBackend,
  type SpokenReplyProvider,
} from "@t3tools/contracts/speechSynthesis";
import { T, useGT, Var } from "gt-react";
import { CpuIcon, PlayIcon, SquareIcon, VolumeXIcon } from "lucide-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  speakReply,
  spokenReplyAtom,
  stopSpokenReply,
} from "../../speech/spokenReplies/spokenReplyPlayer";
import { useSpokenReplyVoice } from "../../speech/spokenReplies/useSpokenReplyVoice";
import { useDeclaredReplyVoice } from "../../speech/declaredVoice";
import { useEnvironments } from "../../state/environments";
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
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const OFF = "off";
/** Product names, shown untranslated. */
const PROVIDER_NAMES: Record<SpokenReplyProvider, string> = { kokoro: "Kokoro" };
const PREVIEW_KEY = "spoken-replies:preview";

function ProviderLogo() {
  return <CpuIcon aria-hidden className="size-4 shrink-0" />;
}

/** `af_heart` → `Heart`: Kokoro's ids carry accent and gender in the prefix, shown apart. */
const kokoroVoiceName = (voice: KokoroTtsVoice) => voice.slice(3, 4).toUpperCase() + voice.slice(4);

// One select item per environment and backend it offers.
const choiceValue = (environmentId: EnvironmentId, provider: SpokenReplyProvider) =>
  `${environmentId}\n${provider}`;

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
        description={gt`Hear the agent’s final reply of a turn. Code blocks are skipped, and links are read by their label.`}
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
                  {spoken ? <ProviderLogo /> : <VolumeXIcon aria-hidden className="size-4" />}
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
                        <ProviderLogo />
                        {PROVIDER_NAMES[provider]}
                        <span className="text-muted-foreground">
                          {gt({ context: "speech runs on the server" })`Local`}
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
      />
      {spoken ? (
        <>
          <SettingsRow
            {...setting("spoken-replies-voice")}
            title={gt`Reply voice`}
            description={
              declared
                ? gt`Set in ${{ environment: declaringLabel }}’s config.`
                : gt`Kokoro runs on ${{ environment: declaringLabel }}, with no quota. Its voices speak English.`
            }
            control={
              <div className="flex flex-wrap items-center gap-1.5">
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
                          text: gt`Hi, I’m ${{ voice: kokoroVoiceName(backend.voice) }}. The build passed and the fix is pushed.`,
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
