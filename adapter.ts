import type { AssistantMessage, Message, ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ProgramStatus } from "@earendil-works/pi-tui";

type Awaitable<T> = T | Promise<T>;

export interface ModelRef {
  provider: string;
  id: string;
}

export interface ModelDisplay extends ModelRef {
  thinkingLevel?: ModelThinkingLevel;
}

export interface ModelOption extends ModelRef {
  label?: string;
}

export interface Review {
  title: string;
  lines: readonly string[];
  deny?: boolean;
  confirm?: string;
  submit: (allow: boolean) => Awaitable<string>;
}

export interface Approval extends Review {
  id: string | number;
  key: string | number;
}

export type Submission = string | Review | undefined;
export type Action = () => Awaitable<Submission>;

export type ControlAction =
  | ({ type: "model" } & ModelRef)
  | { type: "thinking"; thinkingLevel: ModelThinkingLevel }
  | { type: "followUp"; content: string }
  | { type: "compact"; instructions?: string };

export interface ConversationControls {
  model?: ModelDisplay;
  models?: readonly ModelOption[];
  cycleModels?: readonly ModelRef[];
  thinkingLevels?: readonly ModelThinkingLevel[];
  session?: { id: string | number; state?: string; queued?: number; tokens?: number };
  followUp?: boolean;
  compact?: boolean;
  submit?: (action: ControlAction) => Awaitable<Submission>;
}

export interface ToolSlot {
  callId: string;
  status: string;
  output?: string | undefined;
}

export interface ChatSnapshot {
  cursor: number;
  messages: readonly Message[];
  partial: AssistantMessage | null;
  tools: readonly ToolSlot[];
  label: string;
  program: ProgramStatus;
  notice?: string | undefined;
  approval?: Approval | undefined;
  controls?: ConversationControls;
}

export interface DurableChatAdapter {
  title: string;
  cwd: string;
  access?: string | undefined;
  model?: ModelDisplay;
  read: (after: number) => Awaitable<ChatSnapshot>;
  submit: (value: string) => Awaitable<Submission>;
  close?: () => void;
}

export interface DurableChatOptions {
  theme?: string | undefined;
}
