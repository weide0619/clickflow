import { z } from 'zod';

export const startBatchSchema = z.object({
  scenarioId: z.enum(['excel-to-form', 'invoice-collector']),
  faults: z.record(z.unknown()).optional(),
  headless: z.boolean().optional(),
});

export const recoverBatchSchema = z
  .object({
    headless: z.boolean().optional(),
  })
  .optional()
  .default({});
