import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { ModelTargetSchema, SwitchWaitingSchema, type ModelTarget } from "../../shared/model-switch";
import { createRowFile } from "../reservations/row-file";

const SwitchRowSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  target: ModelTargetSchema,
  modelLabel: z.string().optional(),
  resetAt: z.string().nullable(),
  dueAt: z.string(),
  state: z.enum(["pending", "sending"]),
  waiting: SwitchWaitingSchema.optional().catch(undefined),
  failures: z.number().int().nonnegative().default(0),
});

export type SwitchRow = z.infer<typeof SwitchRowSchema>;

const LimitedRowSchema = z.object({
  agentId: z.string(),
  target: ModelTargetSchema,
  resetAt: z.string().nullable(),
  at: z.string(),
});

export type LimitedRow = z.infer<typeof LimitedRowSchema>;

const decoder = <T>(schema: z.ZodType<T>) => (raw: unknown): T | null => {
  const checked = schema.safeParse(raw);
  return checked.success ? checked.data : null;
};

function defaultDirectory(): string {
  return join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "plugin-data", "usage-auto-resume");
}

export function createSwitchStore(directory = defaultDirectory(), onChange?: () => void) {
  const switches = createRowFile<SwitchRow>({
    path: join(directory, "switches.json"), noun: "model switch", field: "switches", decode: decoder(SwitchRowSchema), onChange,
  });
  const limited = createRowFile<LimitedRow>({
    path: join(directory, "limited-models.json"), noun: "limited model", field: "limited", decode: decoder(LimitedRowSchema), onChange,
  });
  return {
    list: () => switches.list(),
    /** `change` gets the conversation's switch as stored now. `undefined` leaves it, `null` removes it. */
    update: <R>(agentId: string, change: (current: SwitchRow | null) => { next: SwitchRow | null | undefined; result: R }): Promise<R> =>
      switches.edit((rows) => {
        const { next, result } = change(rows.find((row) => row.agentId === agentId) ?? null);
        if (next === undefined) return { result };
        const rest = rows.filter((row) => row.agentId !== agentId);
        return { rows: next ? [...rest, next] : rest, result };
      }),
    limited: () => limited.list(),
    remember: (row: LimitedRow, keep: (row: LimitedRow) => boolean) =>
      limited.edit((rows) => ({
        rows: [...rows.filter((old) => keep(old) && !(old.agentId === row.agentId && old.target.provider === row.target.provider && old.target.model === row.target.model)), row],
        result: undefined,
      })),
    /** Without `target` everything about the conversation is forgotten. */
    forget: (agentId: string, target?: ModelTarget) => {
      const gone = (row: LimitedRow) => row.agentId === agentId
        && (!target || (row.target.provider === target.provider && row.target.model === target.model));
      return limited.edit((rows) => rows.some(gone) ? { rows: rows.filter((row) => !gone(row)), result: undefined } : { result: undefined });
    },
    newId: () => randomUUID(),
  };
}

export type SwitchStore = ReturnType<typeof createSwitchStore>;
