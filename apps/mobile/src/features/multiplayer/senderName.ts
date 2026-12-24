import { setMessageSenderNameSource } from "@t3tools/client-runtime/message-sender";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";

export function installMessageSenderName(): () => void {
  setMessageSenderNameSource(() => {
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    return AsyncResult.isSuccess(preferences) ? preferences.value.senderName : undefined;
  });
  return () => setMessageSenderNameSource(() => undefined);
}
