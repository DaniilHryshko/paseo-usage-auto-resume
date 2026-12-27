import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** The model a conversation is moved to, with the settings it gets there. An empty setting means the provider's own default. */
export const ModelTargetSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  modeId: z.string().min(1).nullable().default(null),
  thinkingOptionId: z.string().min(1).nullable().default(null),
});

export type ModelTarget = z.output<typeof ModelTargetSchema>;

export const SwitchWaitingSchema = z.enum(["turn", "permission", "auth", "usage"]);

export const ScheduledSwitchSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  target: ModelTargetSchema,
  modelLabel: z.string(),
  providerLabel: z.string(),
  resetAt: z.string().nullable(),
  dueAt: z.string(),
  sending: z.boolean(),
  waiting: SwitchWaitingSchema.optional(),
  title: z.string().nullable(),
  workspaceId: z.string().nullable(),
  projectName: z.string().nullable(),
  workspaceName: z.string().nullable(),
});

export type ScheduledSwitch = z.infer<typeof ScheduledSwitchSchema>;

/** A model that stopped at its limit in a conversation which has since moved to another model. */
export const SwitchOfferSchema = ScheduledSwitchSchema.pick({
  agentId: true, target: true, modelLabel: true, providerLabel: true, workspaceId: true, title: true,
}).extend({ resetAt: z.string().nullable() });

export type SwitchOffer = z.infer<typeof SwitchOfferSchema>;

export const listSwitchesRpc = defineRpc({
  name: "auto-resume.switches",
  input: z.object({}),
  output: z.object({ switches: z.array(ScheduledSwitchSchema), offers: z.array(SwitchOfferSchema) }),
});

const ChoiceSchema = z.object({ id: z.string(), label: z.string() });

export const SwitchModelSchema = ChoiceSchema.extend({
  thinking: z.array(ChoiceSchema),
  defaultThinking: z.string().nullable(),
});

export const SwitchProviderSchema = ChoiceSchema.extend({
  models: z.array(SwitchModelSchema),
  modes: z.array(ChoiceSchema),
  defaultMode: z.string().nullable(),
});

export type SwitchProvider = z.infer<typeof SwitchProviderSchema>;

export const SwitchChatSchema = z.object({
  agentId: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
  model: z.string().nullable(),
});

export type SwitchChat = z.infer<typeof SwitchChatSchema>;

export const switchChoicesRpc = defineRpc({
  name: "auto-resume.switch-choices",
  input: z.object({}),
  output: z.object({ providers: z.array(SwitchProviderSchema), chats: z.array(SwitchChatSchema), loading: z.boolean() }),
});

export const ModelLimitSchema = z.object({
  status: z.enum(["ready", "limited", "unknown", "api"]),
  resetAt: z.string().nullable(),
});

export type ModelLimit = z.infer<typeof ModelLimitSchema>;

export const modelLimitRpc = defineRpc({
  name: "auto-resume.model-limit",
  input: z.object({ agentId: z.string(), provider: z.string(), model: z.string() }),
  output: ModelLimitSchema,
});

export const SwitchRefusalSchema = z.enum(["current", "missing", "subagent", "provider_off", "api", "sending", "too_late", "changed"]);

export type SwitchRefusal = z.infer<typeof SwitchRefusalSchema>;

const SwitchSavedSchema = z.discriminatedUnion("saved", [
  z.object({ saved: z.literal(true), dueAt: z.string() }),
  z.object({ saved: z.literal(false), reason: SwitchRefusalSchema }),
]);

export type SwitchSaved = z.infer<typeof SwitchSavedSchema>;

/** Without `dueAt` the switch follows the limit of the target model. */
export const scheduleSwitchRpc = defineRpc({
  name: "auto-resume.schedule-switch",
  input: z.object({ agentId: z.string(), target: ModelTargetSchema, dueAt: z.iso.datetime().nullable() }),
  output: SwitchSavedSchema,
});

export const moveSwitchRpc = defineRpc({
  name: "auto-resume.move-switch",
  input: z.object({ agentId: z.string(), id: z.string(), dueAt: z.iso.datetime() }),
  output: SwitchSavedSchema,
});

export const dismissOfferRpc = defineRpc({
  name: "auto-resume.dismiss-offer",
  input: z.object({ agentId: z.string() }),
  output: z.object({}),
});

export const cancelSwitchRpc = defineRpc({
  name: "auto-resume.cancel-switch",
  input: z.object({ agentId: z.string(), id: z.string() }),
  output: z.object({ canceled: z.boolean() }),
});
