import { z } from 'zod';

export const tableInfoSchema = z.object({ name: z.string(), label: z.string(), parent: z.string() });

export const tablesSchema = z.object({ savedAt: z.number(), tables: z.array(tableInfoSchema) });

export const menuSchema = z.object({
  savedAt: z.number(),
  pages: z.array(z.object({ title: z.string(), path: z.string(), table: z.string().optional() })),
});

export const sysIdTablesSchema = z.array(z.string());

/** Each table, with the time it was found unreadable. */
export const unreadableSchema = z.record(z.string(), z.number());

export const lookupSchema = z.object({
  savedAt: z.number(),
  form: z.enum(['sys_id', 'queryConditions', 'none']).nullable(),
  batch: z.boolean().nullable(),
  groupSize: z.number().int().positive(),
  refused: z.array(z.string()),
  noGraphQl: z.array(z.string()),
});

export const checkLineSchema = z.object({
  label: z.string(),
  status: z.enum(['pass', 'fail']),
  detail: z.string(),
});

export const checkReportSchema = z.object({
  ranAt: z.string(),
  extensionVersion: z.string(),
  chromeVersion: z.string(),
  pageType: z.string(),
  lines: z.array(checkLineSchema),
});

export type CheckLine = z.infer<typeof checkLineSchema>;
export type CheckReport = z.infer<typeof checkReportSchema>;

/** Saved background scripts (PLAN.md section 8.5). Names are unique. */
export const savedScriptSchema = z.object({ name: z.string().min(1).max(100), text: z.string(), savedAt: z.number() });
export const scriptsSchema = z.array(savedScriptSchema);
export const scriptDraftSchema = z.string();

export type SavedScript = z.infer<typeof savedScriptSchema>;
