import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { spokenReplyProviders } from "@t3tools/contracts/speechSynthesis";
import * as Option from "effect/Option";

import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { useDeclaredReplyVoice } from "../declaredVoice";

/** The configured spoken-reply voice, once its environment is connected and can read aloud. */
export function useSpokenReplyVoice() {
  const spoken = useClientSettings((settings) => settings.spokenReplies);
  const environmentId = spoken?.environmentId ?? null;
  const environment = useEnvironment(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const declared = useDeclaredReplyVoice(environmentId);
  const providers = spokenReplyProviders(environment?.serverConfig?.environment.capabilities);
  if (!spoken || providers.length === 0 || !canOperate || !prepared) return null;
  // The server's declared voice wins: it's how one config reaches every device.
  return { prepared, backend: declared ?? spoken.backend, autoSpeak: spoken.autoSpeak };
}
