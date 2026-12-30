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
  /** Whether each step gets a screenshot: the person's switch, and the project's setting. */
  captureScreenshots: boolean;
  /** True when the project turned screenshots off, so the switch has no effect. */
  projectBlocksScreenshots?: boolean;
  error?: string;
  /** Set once the recording has become a test. */
  result?: { testId: string; stepCount: number; missingVariables: string[] };
  name?: string;
};

export type Settings = { serverUrl: string; projectId?: string; captureScreenshots?: boolean };

/** Messages between popup, background and content script. */
export type Msg =
  | {
      type: 'start';
      projectId: string;
      name?: string;
      captureScreenshots?: boolean;
      tabId: number;
      windowId: number;
      url: string;
    }
  | { type: 'pause' | 'resume' | 'undo' | 'retry' | 'discard' | 'dismiss' }
  | { type: 'stop'; name?: string }
  | { type: 'pick'; kind: 'visible' | 'text' }
  | { type: 'checkPage'; kind: 'url' | 'title' }
  | { type: 'step'; step: import('@flowtest/recorder-core').DraftStep }
  | { type: 'hello' };
