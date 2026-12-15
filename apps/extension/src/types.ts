import type { StepInput } from '@flowtest/test-format';

export type PendingEvent =
  { seq: number; op: 'add'; step: StepInput } | { seq: number; op: 'undo' };

export type Session = {
  serverUrl: string;
  projectId: string;
  recordingId: string;
  tabId: number;
  windowId: number;
  status: 'recording' | 'paused' | 'stopping';
  nextSeq: number;
  /** Plain-language lines for the steps recorded so far, for the popup. */
  steps: { id: string; text: string }[];
  /** Events the server has not confirmed yet. Kept in browser storage so a network drop loses nothing. */
  pending: PendingEvent[];
  /** Screenshots (data URLs) not uploaded yet, by step id. */
  shots: Record<string, string>;
  error?: string;
  /** Set once the recording has become a test. */
  result?: { testId: string; stepCount: number; missingVariables: string[] };
  name?: string;
};

export type Settings = { serverUrl: string; projectId?: string };

/** Messages between popup, background and content script. */
export type Msg =
  | {
      type: 'start';
      projectId: string;
      name?: string;
      tabId: number;
      windowId: number;
      url: string;
    }
  | { type: 'pause' | 'resume' | 'undo' | 'retry' | 'discard' | 'dismiss' }
  | { type: 'stop'; name?: string }
  | { type: 'pick'; kind: 'visible' | 'text' }
  | { type: 'step'; step: import('@flowtest/recorder-core').DraftStep }
  | { type: 'hello' };
