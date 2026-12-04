import { useAdoptDeclaredVoice } from "./declaredVoice";

/** Mounted with the chat so a server's declared dictation default reaches this device. */
export function DeclaredVoiceAdopter() {
  useAdoptDeclaredVoice();
  return null;
}
