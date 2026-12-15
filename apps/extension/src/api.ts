import { createApiClient } from '@flowtest/api-client';
import type { StepInput } from '@flowtest/test-format';

export { ApiError } from './api-error.js';
import { ApiError } from './api-error.js';

export type Recording = {
  id: string;
  lastSeq: number;
  status: string;
  name: string;
  captureScreenshots: boolean;
};
export type FinishResult = { testId: string; stepCount: number; missingVariables: string[] };
export type EventInput = { seq: number; op: 'add'; step: StepInput } | { seq: number; op: 'undo' };

/** Everything the recorder asks of the FlowTest server. Tests replace this with a fake. */
export interface Api {
  me(): Promise<{ name: string } | null>;
  projects(): Promise<{ id: string; name: string }[]>;
  createRecording(projectId: string, startUrl: string, name?: string): Promise<Recording>;
  getRecording(id: string): Promise<Recording>;
  postEvents(id: string, events: EventInput[]): Promise<number>;
  putScreenshot(id: string, stepId: string, jpeg: Blob): Promise<void>;
  finish(id: string, name?: string): Promise<FinishResult>;
  discard(id: string): Promise<void>;
}

/** Sign-in is the browser's FlowTest session cookie, so no password or token is stored in the extension. */
export function createApi(serverUrl: string): Api {
  const base = serverUrl.replace(/\/+$/, '');
  const client = createApiClient(base);
  const fail = (res: Response, error: unknown): never => {
    const message =
      (error as { error?: { message?: string } } | undefined)?.error?.message ?? res.statusText;
    throw new ApiError(res.status, message);
  };
  return {
    async me() {
      const { data, response } = await client.GET('/api/v1/me');
      if (response.status === 401) return null;
      if (!data) throw new ApiError(response.status, response.statusText);
      return { name: data.user.name };
    },
    async projects() {
      const { data, error, response } = await client.GET('/api/v1/projects', {
        params: { query: { status: 'active' } },
      });
      if (!data) return fail(response, error);
      return data.items.map((p) => ({ id: p.id, name: p.name }));
    },
    async createRecording(projectId, startUrl, name) {
      const { data, error, response } = await client.POST(
        '/api/v1/projects/{projectId}/recordings',
        {
          params: { path: { projectId } },
          body: { startUrl, ...(name ? { name } : {}) },
        },
      );
      if (!data) return fail(response, error);
      return data;
    },
    async getRecording(id) {
      const { data, error, response } = await client.GET('/api/v1/recordings/{recordingId}', {
        params: { path: { recordingId: id } },
      });
      if (!data) return fail(response, error);
      return data;
    },
    async postEvents(id, events) {
      const { data, error, response } = await client.POST(
        '/api/v1/recordings/{recordingId}/events',
        {
          params: { path: { recordingId: id } },
          body: { events } as never, // the server checks each step against the test format
        },
      );
      if (!data) return fail(response, error);
      return data.lastSeq;
    },
    async putScreenshot(id, stepId, jpeg) {
      // Raw image bytes, so this one call uses fetch directly.
      const res = await fetch(`${base}/api/v1/recordings/${id}/screenshots/${stepId}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'image/jpeg' },
        body: jpeg,
      });
      if (!res.ok) fail(res, await res.json().catch(() => undefined));
    },
    async finish(id, name) {
      const { data, error, response } = await client.POST(
        '/api/v1/recordings/{recordingId}/finish',
        {
          params: { path: { recordingId: id } },
          body: name ? { name } : {},
        },
      );
      if (!data) return fail(response, error);
      return data;
    },
    async discard(id) {
      const { error, response } = await client.POST('/api/v1/recordings/{recordingId}/discard', {
        params: { path: { recordingId: id } },
      });
      if (!response.ok) fail(response, error);
    },
  };
}
