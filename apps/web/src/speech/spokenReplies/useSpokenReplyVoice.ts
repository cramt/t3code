import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";

/** The configured spoken-reply voice, once its environment is connected and can read aloud. */
export function useSpokenReplyVoice() {
  const spoken = useClientSettings((settings) => settings.spokenReplies);
  const environmentId = spoken?.environmentId ?? null;
  const environment = useEnvironment(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const supported = environment?.serverConfig?.environment.capabilities.spokenReplies === true;
  if (!spoken || !supported || !canOperate || !prepared) return null;
  return { prepared, backend: spoken.backend, autoSpeak: spoken.autoSpeak };
}
