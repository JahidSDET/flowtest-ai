import type * as T from '@babel/types';
import type { Condition, Step } from '@flowtest/test-format';
import type { Found } from './locators.js';

/** Names in one block, function or file. */
export class Env {
  private readonly names = new Map<string, Binding>();
  constructor(readonly parent?: Env) {}
  declare(name: string, value: V, dyn = 0): void {
    this.names.set(name, { value, dyn });
  }
  find(name: string): Binding | undefined {
    return this.names.get(name) ?? this.parent?.find(name);
  }
}
/** `dyn` is how many If blocks (decided only when the test runs) were open when the name was made. */
export interface Binding {
  value: V;
  dyn: number;
}

export type Prim = string | number | boolean | null | undefined;
export type FnNode =
  | T.ArrowFunctionExpression
  | T.FunctionExpression
  | T.FunctionDeclaration
  | T.ClassMethod
  | T.ClassPrivateMethod
  | T.ObjectMethod;

/** What a live read of the page looks at. */
export type ReadKind =
  'text' | 'value' | 'count' | 'visible' | 'checked' | 'enabled' | 'url' | 'title';

/**
 * Everything an expression in a test file can stand for. Nothing here is a real JavaScript
 * function or object from the file: the file is only read, never run.
 */
export type V =
  | { t: 'prim'; v: Prim }
  | { t: 'regex'; source: string; flags: string }
  | { t: 'page' | 'context' | 'browser' | 'request' | 'keyboard' | 'expect' | 'testInfo' }
  | { t: 'test'; layers: Map<string, V>[] }
  | { t: 'loc'; loc: Found }
  | { t: 'frame'; sel: string; desc: string }
  | { t: 'fn'; node: FnNode; env: Env; file: string; self?: V; home?: ClassV }
  | { t: 'native'; call: (args: V[]) => V }
  /** Another uploaded file: gives an exported name. */
  | { t: 'module'; get: (name: string) => V }
  | ClassV
  | ObjV
  | { t: 'arr'; items: V[] }
  /** Read from the page while the test runs; kept by a "save value" step when text needs it. */
  | { t: 'read'; what: ReadKind; loc?: Found; name: string; owner: object; not?: boolean }
  | { t: 'cond'; condition: Condition; not: boolean; owner: object }
  /** An environment variable, which becomes a {{variable}}. */
  | { t: 'env'; name: string }
  /** A value made fresh on every run ({{name}} from a generateValue step). */
  | { t: 'gen'; name: string }
  | { t: 'rand' }
  | { t: 'faker'; path: string[] }
  | { t: 'response'; step: Extract<Step, { type: 'apiRequest' }>; owner: object }
  | { t: 'status'; of: Extract<V, { t: 'response' }> }
  | { t: 'ok'; of: Extract<V, { t: 'response' }> }
  | { t: 'json'; of: Extract<V, { t: 'response' }>; path: string }
  | { t: 'download'; step?: Extract<Step, { type: 'downloadFile' }> }
  | { t: 'downloadName'; of: Extract<V, { t: 'download' }> }
  | { t: 'expectation'; subject: V; not: boolean }
  | { t: 'ns'; name: string }
  | { t: 'unknown'; why: string };

export interface ClassV {
  t: 'class';
  node: T.ClassDeclaration | T.ClassExpression;
  env: Env;
  file: string;
  base?: ClassV;
}
export interface ObjV {
  t: 'obj';
  m: Map<string, V>;
  cls?: ClassV;
}

export const prim = (v: Prim): V => ({ t: 'prim', v });
export const UNDEF: V = prim(undefined);
export const unknown = (why: string): V => ({ t: 'unknown', why });

/** Something in the file has no FlowTest step. The message is shown to the user as the reason. */
export class Unsupported extends Error {}
export function fail(why: string): never {
  throw new Unsupported(why);
}
/** The files are too big or too deep to read; stops the whole import. */
export class TooMuch extends Error {}
/** One test is too long; the others can still be imported. */
export class TooLong extends Error {}
