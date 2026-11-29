import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface CarConversationInput {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly messageKey: string;
  readonly text: string;
  readonly at: number;
  readonly openUrl: string | null;
  readonly meLabel: string;
  readonly replyLabel: string;
  readonly markReadLabel: string;
}

export interface CarReply {
  readonly environmentId: string;
  readonly threadId: string;
  readonly text: string;
}

interface Subscription {
  remove(): void;
}

interface CarModeNativeModule {
  start(title: string, text: string, stopLabel: string): void;
  stop(): void;
  isRunning(): boolean;
  postConversation(input: CarConversationInput): void;
  cancelConversation(environmentId: string, threadId: string): void;
  drainReplies(): ReadonlyArray<CarReply>;
  addListener(event: "onReply", listener: () => void): Subscription;
  addListener(
    event: "onRunningChange",
    listener: (event: { readonly running: boolean }) => void,
  ): Subscription;
}

/** Null off Android and in builds without the module, such as an older dev client. */
export const carModeNative: CarModeNativeModule | null =
  Platform.OS === "android" ? requireOptionalNativeModule<CarModeNativeModule>("T3CarMode") : null;
