import type { TokenScope } from '@flowtest/contracts';

/**
 * What an API token may call. A token acts as the person who made it, so their role still applies on top;
 * this only narrows it. "write" includes "read".
 */
export type Target =
  | { kind: 'none' }
  | { kind: 'project'; id: string }
  | { kind: 'test' | 'suite' | 'run' | 'suiteRun' | 'page'; id: string };

const ID = '([^/]+)';
const RUN_ID = new RegExp(`^/(runs|suite-runs)/${ID}(/(events|cancel|report))?$`);

/** The scopes that allow this call, or an empty list when no token may make it. */
export function scopesFor(method: string, path: string): TokenScope[] {
  const m = method.toUpperCase();
  const get = m === 'GET';
  // Starting and reading runs: the original CI behaviour.
  if (/^\/(tests|suites)\/[^/]+\/runs$/.test(path)) return get ? ['run', 'read'] : ['run'];
  if (RUN_ID.test(path)) return get ? ['run', 'read'] : path.endsWith('/cancel') ? ['run'] : [];
  if (/^\/projects\/[^/]+\/runs$/.test(path)) return get ? ['run', 'read'] : [];
  if (m === 'POST' && /^\/projects\/[^/]+\/tag-runs$/.test(path)) return ['run'];
  // Looking at a live page opens a real browser on the worker, so it needs the run scope.
  if (m === 'POST' && /^\/projects\/[^/]+\/page-looks$/.test(path)) return ['run'];
  if (get) {
    if (path === '/projects') return ['read'];
    if (/^\/projects\/[^/]+$/.test(path)) return ['read'];
    if (/^\/projects\/[^/]+\/(suites|tests|environments|tags|step-groups|data-tables)$/.test(path))
      return ['read'];
    if (/^\/environments\/[^/]+\/headers$/.test(path)) return ['read'];
    if (/^\/tests\/[^/]+(\/versions(\/\d+)?)?$/.test(path)) return ['read'];
    // Page objects (Phase 4): tokens read them and may add new ones (see below).
    if (/^\/projects\/[^/]+\/(pages|elements)$/.test(path)) return ['read'];
    if (/^\/pages\/[^/]+$/.test(path)) return ['read'];
    return [];
  }
  // Creating a project (UI or API type). Tokens limited to some projects are refused by the controller.
  if (m === 'POST' && path === '/projects') return ['write'];
  if (m === 'POST' && /^\/projects\/[^/]+\/(suites|tests|environments)$/.test(path))
    return ['write'];
  // Page objects, data tables and step groups: tokens may add new ones (the path names the project,
  // or for an element the page, so project-limited tokens stay inside their projects). Changing or
  // deleting existing ones still needs a signed-in person.
  if (
    m === 'POST' &&
    /^\/projects\/[^/]+\/(pages|step-groups|data-tables|data-tables\/import|playwright\/import|playwright\/preview)$/.test(
      path,
    )
  )
    return ['write'];
  if (m === 'POST' && /^\/pages\/[^/]+\/elements$/.test(path)) return ['write'];
  if (m === 'PATCH' && /^\/(suites|tests|environments)\/[^/]+$/.test(path)) return ['write'];
  if (m === 'PUT' && /^\/environments\/[^/]+\/headers$/.test(path)) return ['write'];
  if (m === 'PUT' && /^\/projects\/[^/]+\/sign-in$/.test(path)) return ['write'];
  if (m === 'POST' && /^\/tests\/[^/]+\/versions$/.test(path)) return ['write'];
  return [];
}

/** Which project a call is about, so a token limited to some projects cannot reach others. */
export function targetOf(path: string): Target {
  let r = /^\/projects\/([^/]+)/.exec(path);
  if (r) return { kind: 'project', id: r[1]! };
  r = /^\/tests\/([^/]+)/.exec(path);
  if (r) return { kind: 'test', id: r[1]! };
  r = /^\/suites\/([^/]+)/.exec(path);
  if (r) return { kind: 'suite', id: r[1]! };
  r = /^\/pages\/([^/]+)/.exec(path);
  if (r) return { kind: 'page', id: r[1]! };
  r = /^\/runs\/([^/]+)/.exec(path);
  if (r) return { kind: 'run', id: r[1]! };
  r = /^\/suite-runs\/([^/]+)/.exec(path);
  if (r) return { kind: 'suiteRun', id: r[1]! };
  return { kind: 'none' };
}

export function allows(granted: readonly string[], method: string, path: string): boolean {
  const need = scopesFor(method, path);
  const have = new Set(granted);
  if (have.has('write')) have.add('read');
  return need.some((s) => have.has(s));
}
