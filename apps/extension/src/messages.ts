/**
 * Who may send which message. Web pages cannot message this extension at all (it has no
 * externally_connectable entry), but the checks below still apply, so a single bug elsewhere
 * cannot let a page-controlled context start, stop or discard a recording.
 * Control messages come only from the extension's own popup; steps and "hello" only from the
 * recorded tab's content script.
 */
const FROM_TAB = new Set(['step', 'hello']);
const FROM_POPUP = new Set([
  'start',
  'pause',
  'resume',
  'undo',
  'retry',
  'discard',
  'dismiss',
  'stop',
  'pick',
  'checkPage',
]);
const MAX_STEP_JSON = 50_000;

export type Sender = {
  id?: string | undefined;
  url?: string | undefined;
  tab?: { id?: number | undefined } | undefined;
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isWebUrl = (v: unknown) => {
  try {
    const u = new URL(String(v));
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
};

/** Returns null when the message may be handled, otherwise a short reason. */
export function rejectMessage(msg: unknown, sender: Sender, extensionId: string): string | null {
  if (sender.id !== extensionId) return 'unknown sender';
  if (!isObj(msg) || typeof msg.type !== 'string') return 'malformed message';
  const type = msg.type;
  if (FROM_TAB.has(type)) {
    if (sender.tab?.id === undefined) return 'step messages must come from a recorded tab';
    if (type === 'step') {
      const step = msg.step;
      if (!isObj(step) || typeof step.type !== 'string' || typeof step.id !== 'string')
        return 'malformed step';
      if (JSON.stringify(step).length > MAX_STEP_JSON) return 'step too large';
    }
    return null;
  }
  if (!FROM_POPUP.has(type)) return 'unknown message type';
  if (sender.tab) return 'control messages cannot come from a web page';
  if (!sender.url?.startsWith(`chrome-extension://${extensionId}/`))
    return 'control messages must come from the extension popup';
  if (type === 'start') {
    if (
      typeof msg.projectId !== 'string' ||
      msg.projectId.length === 0 ||
      msg.projectId.length > 100
    )
      return 'bad project';
    if (!Number.isInteger(msg.tabId) || !Number.isInteger(msg.windowId)) return 'bad tab';
    if (!isWebUrl(msg.url)) return 'bad start address';
    if (msg.name !== undefined && (typeof msg.name !== 'string' || msg.name.length > 200))
      return 'bad name';
  }
  if (type === 'pick' && msg.kind !== 'visible' && msg.kind !== 'text') return 'bad check kind';
  if (type === 'checkPage' && msg.kind !== 'url' && msg.kind !== 'title') return 'bad check kind';
  return null;
}
