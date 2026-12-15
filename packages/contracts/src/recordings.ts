import { StepSchema } from '@flowtest/test-format';
import { z } from './zod.js';

export const RECORDING_STATUSES = ['RECORDING', 'FINISHED', 'DISCARDED'] as const;

export const RecordingSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  startUrl: z.string(),
  status: z.enum(RECORDING_STATUSES),
  /** The extension resumes sending from lastSeq + 1. */
  lastSeq: z.number().int(),
  testId: z.string().nullable(),
  createdAt: z.string(),
});

export const CreateRecordingSchema = z.object({
  name: z.string().trim().max(120).optional(),
  startUrl: z.string().trim().url('Enter a full web address, like https://example.com/login.'),
});

/** "add" appends a step; "undo" removes the last step. */
export const RecordingEventSchema = z.discriminatedUnion('op', [
  z.object({ seq: z.number().int().min(1), op: z.literal('add'), step: StepSchema }),
  z.object({ seq: z.number().int().min(1), op: z.literal('undo') }),
]);

export const PostEventsSchema = z.object({
  events: z.array(RecordingEventSchema).min(1).max(200),
});
export const PostEventsResultSchema = z.object({
  /** Highest sequence number stored. Events at or below it are ignored on a resend. */
  lastSeq: z.number().int(),
});

export const FinishRecordingSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name for the test.').max(120).optional(),
  suiteId: z.string().nullable().optional(),
});
export const FinishRecordingResultSchema = z.object({
  testId: z.string(),
  stepCount: z.number().int(),
  /** Variables the steps use ({{name}}) that the project does not have yet. */
  missingVariables: z.array(z.string()),
});

export const ArtifactSchema = z.object({
  id: z.string(),
  stepId: z.string().nullable(),
  contentType: z.string(),
  bytes: z.number().int(),
});
export const TestScreenshotsSchema = z.object({ items: z.array(ArtifactSchema) });
