import { posix } from 'node:path';
import type * as T from '@babel/types';
import {
  condition,
  field,
  includes,
  jsonAt,
  keepJson,
  onExpect,
  onFrame,
  onKeyboard,
  onLocator,
  onPage,
  onRequest,
  onResponse,
  toJson,
  type Host,
} from './api.js';
import { Recorder, inert, safeName, type GenSpec, type ImportIssue } from './recorder.js';
import {
  Env,
  TooMuch,
  UNDEF,
  Unsupported,
  fail,
  prim,
  unknown,
  type ClassV,
  type ObjV,
  type V,
} from './values.js';

type Fn = Extract<V, { t: 'fn' }>;
/** How a list of statements ended. */
type Signal = { kind: 'return'; value: V } | { kind: 'break' } | { kind: 'continue' } | undefined;

export interface Scope {
  title: string;
  parent?: Scope;
  skipped: boolean;
  tags: string[];
  hooks: {
    when: 'beforeAll' | 'beforeEach' | 'afterEach' | 'afterAll';
    fn: Fn;
    node: T.Node;
    file: string;
  }[];
}
export interface FoundTest {
  title: string;
  scope: Scope;
  file: string;
  line: number;
  skipped: boolean;
  tags: string[];
  body: Fn;
  layers: Map<string, V>[];
}
export interface SourceFile {
  path: string;
  code: string;
  ast?: T.File;
  json?: unknown;
}

/** Limits that keep a hostile or huge file from holding up the server. */
const MAX_WORK = 400_000;
const MAX_DEPTH = 60;
const MAX_TEXT = 20_000;
const MAX_ITEMS = 2_000;
const MAX_TESTS = 500;
const MAX_ROUNDS = 200;

const LATER = 'This value is only known while the test runs.';
const FAKER: Record<string, GenSpec['kind']> = {
  'internet.email': 'email',
  'internet.exampleEmail': 'email',
  'internet.userName': 'username',
  'internet.username': 'username',
  'internet.password': 'password',
  'person.firstName': 'firstName',
  'person.lastName': 'lastName',
  'person.fullName': 'fullName',
  'name.firstName': 'firstName',
  'name.lastName': 'lastName',
  'name.fullName': 'fullName',
  'name.findName': 'fullName',
  'phone.number': 'phone',
  'phone.phoneNumber': 'phone',
  'location.streetAddress': 'address',
  'address.streetAddress': 'address',
  'company.name': 'company',
  'company.companyName': 'company',
  'string.uuid': 'uuid',
  'datatype.uuid': 'uuid',
  'string.alphanumeric': 'text',
  'string.alpha': 'text',
  'random.alphaNumeric': 'text',
  'lorem.word': 'text',
  'lorem.words': 'text',
  'lorem.sentence': 'text',
  'number.int': 'number',
  'datatype.number': 'number',
};

/** Reads the files' code the way a careful person would: following it, without running any of it. */
export class Interpreter implements Host {
  readonly tests: FoundTest[] = [];
  readonly gens = new Map<string, GenSpec>();
  readonly envNames = new Set<string>();
  /** Remarks about code outside any test. */
  readonly loose: ImportIssue[] = [];
  testIdAttribute: string;

  private work = 0;
  private depth = 0;
  private dyn = 0;
  private file = '';
  private at: T.Node | undefined;
  private varHint = '';
  private current: Recorder | undefined;
  private scope: Scope = { title: '', skipped: false, tags: [], hooks: [] };
  private readonly passing = new Set<Env>();
  private readonly modules = new Map<string, Env>();
  private readonly byPath: Map<string, SourceFile>;

  constructor(
    files: SourceFile[],
    readonly projectTestId: string,
  ) {
    this.byPath = new Map(files.map((f) => [f.path, f]));
    this.testIdAttribute = projectTestId;
  }

  // ---- Host ----
  rec(): Recorder {
    return this.current ?? fail('This works on the page outside a test, so it belongs to no test.');
  }
  call(fn: V, args: V[]): V {
    if (fn.t === 'native') return fn.call(args);
    if (fn.t !== 'fn')
      return fail(fn.t === 'unknown' ? fn.why : 'This is not a function in these files.');
    return this.callFn(fn, args);
  }
  hint(): string {
    return this.varHint || 'value';
  }
  changed(why: string): void {
    this.note('changed', why, this.at);
  }
  missing(why: string): void {
    this.note('missing', why, this.at);
  }

  private note(level: ImportIssue['level'], reason: string, node: T.Node | undefined): void {
    const src = this.byPath.get(this.file)?.code ?? '';
    const code = node ? src.slice(node.start ?? 0, node.end ?? 0) : '';
    const issue: ImportIssue = {
      level,
      reason,
      file: this.file,
      line: node?.loc?.start.line ?? 0,
      code: inert((code.split('\n')[0] ?? '').trim().slice(0, 200)).replace(/;$/, ''),
    };
    if (this.current) this.current.issue(issue);
    else this.loose.push(issue);
  }

  /** Plain text for a value; values read while the test runs become {{variables}}. */
  text(v: V): string {
    switch (v.t) {
      case 'prim':
        if (v.v === undefined || v.v === null) return fail('A value is missing here.');
        return String(v.v);
      case 'env': {
        const name = /^(PLAYWRIGHT_|PW_|TEST_)?BASE_?URL$/i.test(v.name)
          ? 'baseUrl'
          : safeName(v.name, 'value');
        if (name !== 'baseUrl') this.envNames.add(name);
        return `{{${name}}}`;
      }
      case 'gen':
        return `{{${v.name}}}`;
      case 'rand':
        return `{{${this.gen('text', { kind: 'text', length: 8 })}}}`;
      case 'read':
        if (v.owner !== this.current)
          return fail('This value comes from another test. FlowTest runs each test on its own.');
        if (!v.name) return fail('FlowTest cannot keep this value for later steps.');
        this.current.need(v.name);
        return `{{${v.name}}}`;
      case 'json':
      case 'status':
        return keepJson(this, v);
      case 'downloadName': {
        const step = v.of.step;
        if (!step) return fail('The click that starts this download was not found.');
        step.saveName ??= this.rec().freeName('downloadName');
        return `{{${step.saveName}}}`;
      }
      case 'unknown':
        return fail(v.why);
      case 'regex':
        return `/${v.source}/${v.flags}`;
      default:
        return fail('This value is not plain text.');
    }
  }

  private gen(hint: string, spec: GenSpec): string {
    const base = safeName(hint, 'made');
    let name = `${base}_1`;
    for (let n = 2; this.gens.has(name); n++) name = `${base}_${String(n)}`;
    if (this.gens.size >= 300) throw new TooMuch('These files make too many random values.');
    this.gens.set(name, spec);
    return name;
  }

  private tick(n = 1): void {
    this.work += n;
    if (this.work > MAX_WORK)
      throw new TooMuch('These files do too much to read in one go. Import fewer files at a time.');
  }

  // ---- files ----
  runFile(path: string): Env {
    const known = this.modules.get(path);
    if (known) return known;
    const env = new Env();
    this.modules.set(path, env);
    const src = this.byPath.get(path);
    if (src?.json !== undefined) {
      env.declare('default', this.fromJson(src.json));
      return env;
    }
    if (!src?.ast) return env;
    const before = { file: this.file, at: this.at, current: this.current, scope: this.scope };
    this.file = path;
    this.current = undefined;
    this.scope = { title: '', skipped: false, tags: [], hooks: [] };
    try {
      this.block(src.ast.program.body, env);
    } finally {
      Object.assign(this, before);
    }
    return env;
  }

  private fromJson(x: unknown): V {
    this.tick();
    if (Array.isArray(x)) return { t: 'arr', items: x.map((y) => this.fromJson(y)) };
    if (x && typeof x === 'object')
      return { t: 'obj', m: new Map(Object.entries(x).map(([k, y]) => [k, this.fromJson(y)])) };
    return prim(x as string | number | boolean | null);
  }

  /** The uploaded file an import means. Folders may be lost on upload, so a unique file name is enough. */
  private resolve(spec: string): string | undefined {
    const has = (p: string) =>
      ['', '.ts', '.js', '.mjs', '.mts', '.tsx', '.jsx', '.json', '/index.ts', '/index.js']
        .map((e) => p + e)
        .find((q) => this.byPath.has(q));
    const bare = spec.replace(/\.(js|mjs)$/, '');
    if (spec.startsWith('.')) {
      const joined = posix.join(posix.dirname(this.file), spec);
      const hit = has(joined) ?? has(posix.join(posix.dirname(this.file), bare));
      if (hit) return hit;
    }
    const stem = (p: string) => p.replace(/\.(d\.)?[cm]?[jt]sx?$/, '').replace(/\/index$/, '');
    const tail = stem(bare).replace(/^[@~]?\/|^(\.\.?\/)+|^@\w*\//g, '');
    const ends = [...this.byPath.keys()].filter(
      (p) => stem(p) === tail || stem(p).endsWith(`/${tail}`),
    );
    if (ends.length === 1) return ends[0];
    if (!spec.startsWith('.')) return undefined;
    const base = posix.basename(tail);
    const named = [...this.byPath.keys()].filter((p) => posix.basename(stem(p)) === base);
    return named.length === 1 ? named[0] : undefined;
  }

  private moduleOf(spec: string): V {
    if (/^(@playwright\/test|playwright\/test|playwright)$/.test(spec))
      return {
        t: 'obj',
        m: new Map<string, V>([
          ['test', { t: 'test', layers: [] }],
          ['default', { t: 'test', layers: [] }],
          ['expect', { t: 'expect' }],
          ['defineConfig', { t: 'native', call: (a) => a[0] ?? UNDEF }],
          [
            'devices',
            unknown('The device is chosen when the test is run (Device, on the run panel).'),
          ],
        ]),
      };
    if (/^playwright-bdd/.test(spec) || /cucumber/.test(spec))
      return unknown('BDD tests (Given, When, Then) cannot be imported, only plain test() files.');
    if (/^(@faker-js\/faker|faker)(\/|$)/.test(spec)) {
      const f: V = { t: 'faker', path: [] };
      return {
        t: 'obj',
        m: new Map([
          ['faker', f],
          ['default', f],
        ]),
      };
    }
    const path = this.resolve(spec);
    if (path) {
      const env = this.runFile(path);
      return { t: 'module', get: (n) => this.exported(env, n, spec) };
    }
    return unknown(
      /^[.@~]|^(src|tests|pages|utils|helpers)\//.test(spec) && !spec.startsWith('@types')
        ? `It comes from "${spec}", which is not among the files you chose. Add that file and import again.`
        : `It comes from the package "${spec}", which FlowTest does not have.`,
    );
  }
  private exported(env: Env, name: string, spec: string): V {
    const all = env.find('export *')?.value;
    const passed = () => {
      // Two files that pass on each other's names would go round for ever.
      if (all?.t !== 'arr' || this.passing.has(env)) return undefined;
      this.passing.add(env);
      try {
        for (const m of all.items) {
          const v = m.t === 'module' ? m.get(name) : undefined;
          if (v && v.t !== 'unknown') return v;
        }
        return undefined;
      } finally {
        this.passing.delete(env);
      }
    };
    return (
      env.find(`export ${name}`)?.value ??
      env.find(name)?.value ??
      passed() ??
      unknown(`"${name}" was not found in "${spec}".`)
    );
  }
  private fromModule(mod: V, name: string): V {
    if (mod.t === 'module') return mod.get(name);
    if (mod.t === 'obj') return mod.m.get(name) ?? unknown(`FlowTest does not know "${name}".`);
    return mod;
  }
  /** What the config file sets for every test. */
  config(path: string): { baseUrl?: string; testIdAttribute?: string } {
    const use = field(this.runFile(path).find('export default')?.value, 'use');
    const get = (k: string) => {
      const v = field(use, k);
      return v.t === 'prim' && typeof v.v === 'string' ? v.v : undefined;
    };
    const baseUrl = get('baseURL');
    const testIdAttribute = get('testIdAttribute');
    return { ...(baseUrl ? { baseUrl } : {}), ...(testIdAttribute ? { testIdAttribute } : {}) };
  }

  // ---- statements ----
  private block(list: T.Statement[], env: Env): Signal {
    for (const s of list) {
      const d =
        s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration'
          ? s.declaration
          : s;
      if (d?.type === 'FunctionDeclaration' && d.id)
        env.declare(d.id.name, this.fn(d, env), this.dyn);
    }
    for (const s of list) {
      const end = this.statement(s, env);
      if (end) return end;
    }
    return undefined;
  }

  /** One statement. What has no FlowTest step becomes a remark, and reading goes on after it. */
  private statement(s: T.Statement, env: Env): Signal {
    this.tick();
    const at = this.at;
    const file = this.file;
    const depth = this.depth;
    const dyn = this.dyn;
    this.at = s;
    try {
      return this.exec(s, env);
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      this.file = file;
      this.depth = depth;
      this.dyn = dyn;
      this.note('missing', e.message, s);
      return undefined;
    } finally {
      this.at = at;
    }
  }

  private exec(s: T.Statement, env: Env): Signal {
    switch (s.type) {
      case 'ExpressionStatement':
        this.value(s.expression, env);
        return undefined;
      case 'VariableDeclaration':
        for (const d of s.declarations) this.declaration(d, env);
        return undefined;
      case 'ClassDeclaration':
        if (s.id) env.declare(s.id.name, this.cls(s, env), this.dyn);
        return undefined;
      case 'BlockStatement':
        return this.block(s.body, new Env(env));
      case 'ReturnStatement':
        return { kind: 'return', value: s.argument ? this.value(s.argument, env) : UNDEF };
      case 'BreakStatement':
        return { kind: 'break' };
      case 'ContinueStatement':
        return { kind: 'continue' };
      case 'IfStatement':
        return this.ifStatement(s, env);
      case 'ForStatement':
      case 'ForOfStatement':
      case 'ForInStatement':
        return this.loop(s, env);
      case 'TryStatement': {
        if (s.handler)
          this.note(
            'changed',
            'The steps inside "try" must work in FlowTest; what "catch" does is left out.',
            s,
          );
        const end = this.block(s.block.body, new Env(env));
        const last = s.finalizer ? this.block(s.finalizer.body, new Env(env)) : undefined;
        return last ?? end;
      }
      case 'ThrowStatement':
        return fail('FlowTest cannot stop a test from its own code. Use a check step instead.');
      case 'WhileStatement':
      case 'DoWhileStatement':
        return fail('A loop that depends on the page is not imported. A Repeat step can do this.');
      case 'SwitchStatement':
        return this.switchStatement(s, env);
      case 'ImportDeclaration':
        this.importNames(s, env);
        return undefined;
      case 'ExportNamedDeclaration':
        if (s.declaration) return this.exec(s.declaration, env);
        for (const x of s.specifiers) {
          if (x.type !== 'ExportSpecifier') continue;
          const out = x.exported.type === 'Identifier' ? x.exported.name : x.exported.value;
          const v = s.source
            ? this.fromModule(this.moduleOf(s.source.value), nameOf(x.local))
            : (env.find(nameOf(x.local))?.value ?? UNDEF);
          env.declare(`export ${out}`, v);
        }
        return undefined;
      case 'ExportAllDeclaration': {
        const path = this.resolve(s.source.value);
        if (path) this.reexport(this.runFile(path), env);
        return undefined;
      }
      case 'ExportDefaultDeclaration': {
        const d = s.declaration;
        const v =
          d.type === 'FunctionDeclaration'
            ? this.fn(d, env)
            : d.type === 'ClassDeclaration'
              ? this.cls(d, env)
              : d.type === 'TSDeclareFunction'
                ? UNDEF
                : this.value(d, env);
        env.declare('export default', v);
        if ((d.type === 'ClassDeclaration' || d.type === 'FunctionDeclaration') && d.id)
          env.declare(d.id.name, v);
        return undefined;
      }
      case 'TSEnumDeclaration': {
        const m = new Map<string, V>();
        let next = 0;
        const members = 'body' in s && s.body ? s.body.members : [];
        for (const x of members) {
          const v = x.initializer ? this.value(x.initializer, env) : prim(next);
          if (v.t === 'prim' && typeof v.v === 'number') next = v.v + 1;
          m.set(
            x.id.type === 'Identifier' ? x.id.name : 'value' in x.id ? String(x.id.value) : '',
            v,
          );
        }
        env.declare(s.id.name, { t: 'obj', m });
        return undefined;
      }
      default:
        // Types, empty statements and hoisted functions make no steps.
        return undefined;
    }
  }

  private reexport(from: Env, to: Env): void {
    const link: V = { t: 'module', get: (n) => this.exported(from, n, '') };
    const all = to.find('export *')?.value;
    to.declare('export *', { t: 'arr', items: [...(all?.t === 'arr' ? all.items : []), link] });
  }

  private importNames(s: T.ImportDeclaration, env: Env): void {
    if (s.importKind === 'type') return;
    const mod = this.moduleOf(s.source.value);
    for (const x of s.specifiers) {
      if (x.type === 'ImportNamespaceSpecifier') env.declare(x.local.name, mod);
      else {
        const name = x.type === 'ImportDefaultSpecifier' ? 'default' : nameOf(x.imported);
        const v = this.fromModule(mod, name);
        env.declare(x.local.name, v);
      }
    }
  }

  private declaration(d: T.VariableDeclarator, env: Env): void {
    if (d.id.type === 'VoidPattern') return;
    const hint = this.varHint;
    if (d.id.type === 'Identifier') this.varHint = d.id.name;
    try {
      const v = d.init ? this.value(d.init, env) : UNDEF;
      this.bind(d.id, v, env);
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      this.bind(d.id, unknown(e.message), env);
      // Code that only works out a value matters when a step uses it, and is reported there.
      if (d.init && this.touchesPage(d.init)) throw e;
    } finally {
      this.varHint = hint;
    }
  }
  private touchesPage(n: T.Node): boolean {
    const src = this.byPath.get(this.file)?.code ?? '';
    return this.current !== undefined && /\bawait\b/.test(src.slice(n.start ?? 0, n.end ?? 0));
  }

  private bind(p: T.Node, v: V, env: Env): void {
    switch (p.type) {
      case 'Identifier':
        env.declare(p.name, v, this.dyn);
        return;
      case 'AssignmentPattern':
        this.bind(p.left, isUndef(v) ? this.value(p.right, env) : v, env);
        return;
      case 'ObjectPattern': {
        const used = new Set<string>();
        for (const x of p.properties) {
          if (x.type === 'RestElement') {
            const m = v.t === 'obj' ? new Map([...v.m].filter(([k]) => !used.has(k))) : undefined;
            this.bind(x.argument, m ? { t: 'obj', m } : unknown(LATER), env);
            continue;
          }
          const key = this.key(x.key, x.computed, env);
          used.add(key);
          let part: V;
          try {
            part = this.member(v, key);
          } catch (e) {
            if (!(e instanceof Unsupported)) throw e;
            part = unknown(e.message);
          }
          this.bind(x.value, part, env);
        }
        return;
      }
      case 'ArrayPattern':
        p.elements.forEach((x, i) => {
          if (!x) return;
          if (x.type === 'RestElement')
            this.bind(
              x.argument,
              v.t === 'arr' ? { t: 'arr', items: v.items.slice(i) } : unknown(LATER),
              env,
            );
          else
            this.bind(
              x,
              v.t === 'arr'
                ? (v.items[i] ?? UNDEF)
                : v.t === 'json'
                  ? jsonAt(v, String(i))
                  : unknown(v.t === 'unknown' ? v.why : LATER),
              env,
            );
        });
        return;
      case 'TSParameterProperty':
        this.bind(p.parameter, v, env);
        return;
      default:
        fail('This way of naming values could not be read.');
    }
  }

  private ifStatement(s: T.IfStatement, env: Env): Signal {
    const test = this.value(s.test, env);
    const known = truthy(test);
    if (known !== undefined) {
      const branch = known ? s.consequent : s.alternate;
      return branch ? this.statementIn(branch, env) : undefined;
    }
    const c = condition(this, test);
    if (!c)
      return fail(
        'An If step can look at an element, its text or the address, and this looks at something else.',
      );
    const r = this.rec();
    const yes = c.not ? s.alternate : s.consequent;
    const no = c.not ? s.consequent : s.alternate;
    r.open({ type: 'if', condition: c.condition });
    this.dyn++;
    const branch = (b: T.Statement | null | undefined) => {
      if (b && this.statementIn(b, env))
        this.note(
          'missing',
          'The test stops early here. In FlowTest it goes on with the next step.',
          b,
        );
    };
    try {
      branch(yes);
      if (no) {
        r.add({ type: 'else' });
        branch(no);
      }
    } finally {
      this.dyn--;
      r.close();
    }
    return undefined;
  }
  private statementIn(s: T.Statement, env: Env): Signal {
    return s.type === 'BlockStatement' ? this.block(s.body, new Env(env)) : this.statement(s, env);
  }

  private switchStatement(s: T.SwitchStatement, env: Env): Signal {
    const v = this.value(s.discriminant, env);
    const inner = new Env(env);
    let on = false;
    const start = s.cases.findIndex((c) => c.test && same(v, this.value(c.test, env)) === true);
    const from = start >= 0 ? start : s.cases.findIndex((c) => !c.test);
    for (const [i, c] of s.cases.entries()) {
      on ||= i === from;
      if (!on) continue;
      const end = this.block(c.consequent, inner);
      if (end?.kind === 'break') return undefined;
      if (end) return end;
    }
    return undefined;
  }

  private loop(s: T.ForStatement | T.ForOfStatement | T.ForInStatement, env: Env): Signal {
    const round = (inner: Env): Signal | 'stop' => {
      const end = this.statementIn(s.body, inner);
      if (end?.kind === 'break') return 'stop';
      return end?.kind === 'return' ? end : undefined;
    };
    if (s.type === 'ForStatement') {
      const outer = new Env(env);
      if (s.init?.type === 'VariableDeclaration') this.exec(s.init, outer);
      else if (s.init) this.value(s.init, outer);
      for (let n = 0; ; n++) {
        const go = s.test ? truthy(this.value(s.test, outer)) : true;
        if (go === undefined)
          fail('How many times this repeats is only known while the test runs.');
        if (!go) return undefined;
        if (n >= MAX_ROUNDS)
          fail(`This repeats more than ${String(MAX_ROUNDS)} times. Use a Repeat step.`);
        const end = round(outer);
        if (end === 'stop') return undefined;
        if (end) return end;
        if (s.update) this.value(s.update, outer);
      }
    }
    const over = this.value(s.right, env);
    const items =
      s.type === 'ForOfStatement'
        ? this.list(over)
        : over.t === 'obj'
          ? [...over.m.keys()].map(prim)
          : this.list(over).map((_, i) => prim(String(i)));
    if (items.length > MAX_ROUNDS)
      fail(`This repeats more than ${String(MAX_ROUNDS)} times. Use a data table.`);
    for (const item of items) {
      const inner = new Env(env);
      if (s.left.type === 'VariableDeclaration') this.bind(s.left.declarations[0]!.id, item, inner);
      else this.assign(s.left, item, env);
      const end = round(inner);
      if (end === 'stop') return undefined;
      if (end) return end;
    }
    return undefined;
  }

  // ---- functions and classes ----
  private fn(node: Fn['node'], env: Env, self?: V, home?: ClassV): Fn {
    return {
      t: 'fn',
      node,
      env,
      file: this.file,
      ...(self ? { self } : {}),
      ...(home ? { home } : {}),
    };
  }

  private callFn(f: Fn, args: V[]): V {
    if (this.depth >= MAX_DEPTH) fail('The functions here call each other too deeply to follow.');
    if (f.node.type !== 'ArrowFunctionExpression' && f.node.generator)
      fail('This kind of function could not be read.');
    const env = new Env(f.env);
    const before = { file: this.file, at: this.at };
    this.depth++;
    this.file = f.file;
    try {
      if (f.node.type !== 'ArrowFunctionExpression') {
        env.declare('this', f.self ?? UNDEF);
        if (f.home) env.declare('home object', f.home);
      }
      f.node.params.forEach((p, i) => {
        if (p.type === 'RestElement')
          this.bind(p.argument, { t: 'arr', items: args.slice(i) }, env);
        else this.bind(p, args[i] ?? UNDEF, env);
        if (p.type === 'TSParameterProperty' && f.self?.t === 'obj') {
          const id = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
          if (id.type === 'Identifier') f.self.m.set(id.name, env.find(id.name)?.value ?? UNDEF);
        }
      });
      if (f.node.body.type !== 'BlockStatement') return this.value(f.node.body, env);
      const end = this.block(f.node.body.body, env);
      return end?.kind === 'return' ? end.value : UNDEF;
    } finally {
      this.depth--;
      Object.assign(this, before);
    }
  }

  private cls(node: ClassV['node'], env: Env): ClassV {
    const base = node.superClass ? this.value(node.superClass, env) : undefined;
    const c: ClassV = { t: 'class', node, env, file: this.file };
    if (base?.t === 'class') c.base = base;
    else if (base)
      fail(base.t === 'unknown' ? base.why : 'The class this builds on could not be read.');
    return c;
  }
  private inFile<R>(file: string, run: () => R): R {
    const before = this.file;
    this.file = file;
    try {
      return run();
    } finally {
      this.file = before;
    }
  }

  private construct(c: ClassV, args: V[]): V {
    const self: ObjV = { t: 'obj', m: new Map(), cls: c };
    this.init(c, self, args);
    return self;
  }
  private init(c: ClassV, self: ObjV, args: V[]): void {
    if (this.depth >= MAX_DEPTH) fail('The classes here are too deep to follow.');
    const fields = () => {
      for (const x of c.node.body.body) {
        if ((x.type !== 'ClassProperty' && x.type !== 'ClassPrivateProperty') || x.static) continue;
        const env = new Env(c.env);
        env.declare('this', self);
        const key =
          x.type === 'ClassPrivateProperty'
            ? `#${x.key.id.name}`
            : this.key(x.key, x.computed, env);
        if (x.value)
          self.m.set(
            key,
            this.lazy(() => this.inFile(c.file, () => this.value(x.value!, env))),
          );
        else if (!self.m.has(key)) self.m.set(key, UNDEF);
      }
    };
    const ctor = c.node.body.body.find(
      (x): x is T.ClassMethod => x.type === 'ClassMethod' && x.kind === 'constructor' && !!x.body,
    );
    if (!ctor) {
      if (c.base) this.init(c.base, self, args);
      fields();
      return;
    }
    if (!c.base) fields();
    const f = this.inFile(c.file, () => this.fn(ctor, c.env, self, c));
    const env = new Env(c.env);
    env.declare('super call', {
      t: 'native',
      call: (a) => {
        if (c.base) this.init(c.base, self, a);
        fields();
        return UNDEF;
      },
    });
    this.callFn({ ...f, env }, args);
  }
  /** A value that could not be read is only a problem when a step uses it. */
  private lazy(run: () => V): V {
    try {
      return run();
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      return unknown(e.message);
    }
  }

  private method(c: ClassV | undefined, name: string, self: V, isStatic = false): V | undefined {
    for (let k = c; k; k = k.base) {
      const home = k;
      for (const x of k.node.body.body) {
        if (x.type === 'ClassMethod' || x.type === 'ClassPrivateMethod') {
          const key =
            x.type === 'ClassPrivateMethod'
              ? `#${x.key.id.name}`
              : x.computed
                ? ''
                : keyName(x.key);
          if (
            key !== name ||
            !!x.static !== isStatic ||
            x.kind === 'constructor' ||
            x.kind === 'set'
          )
            continue;
          const f = this.inFile(home.file, () => this.fn(x, home.env, self, home));
          return x.kind === 'get' ? this.callFn(f, []) : f;
        }
        if (
          isStatic &&
          x.type === 'ClassProperty' &&
          x.static &&
          !x.computed &&
          keyName(x.key) === name
        )
          return x.value ? this.inFile(home.file, () => this.value(x.value!, home.env)) : UNDEF;
      }
    }
    return undefined;
  }

  // ---- expressions ----
  private key(k: T.Node, computed: boolean | undefined, env: Env): string {
    if (!computed && k.type === 'Identifier') return k.name;
    if (k.type === 'PrivateName') return `#${k.id.name}`;
    return this.text(this.value(k as T.Expression, env));
  }

  private value(n: T.Node, env: Env): V {
    this.tick();
    switch (n.type) {
      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
        return prim(n.value);
      case 'NullLiteral':
        return prim(null);
      case 'RegExpLiteral':
        return { t: 'regex', source: n.pattern, flags: n.flags };
      case 'TemplateLiteral': {
        let s = '';
        n.quasis.forEach((q, i) => {
          s += q.value.cooked ?? '';
          const x = n.expressions[i];
          if (x) s += this.text(this.value(x, env));
        });
        return this.str(s);
      }
      case 'Identifier':
        return this.name(n.name, env);
      case 'ThisExpression':
        return env.find('this')?.value ?? UNDEF;
      case 'AwaitExpression':
        return this.value(n.argument, env);
      case 'ParenthesizedExpression':
      case 'TSAsExpression':
      case 'TSNonNullExpression':
      case 'TSSatisfiesExpression':
      case 'TSTypeAssertion':
      case 'TSInstantiationExpression':
        return this.value(n.expression, env);
      case 'SequenceExpression': {
        let v: V = UNDEF;
        for (const x of n.expressions) v = this.value(x, env);
        return v;
      }
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        return this.fn(n, env);
      case 'ClassExpression':
        return this.cls(n, env);
      case 'ObjectExpression':
        return this.object(n, env);
      case 'ArrayExpression':
        return this.items({ t: 'arr', items: this.args(n.elements, env) });
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const o = n.object.type === 'Super' ? undefined : this.value(n.object, env);
        const key = this.key(n.property, n.computed, env);
        if (!o) {
          const home = env.find('home object')?.value;
          const base = home?.t === 'class' ? home.base : undefined;
          return this.method(base, key, env.find('this')?.value ?? UNDEF) ?? UNDEF;
        }
        if ('optional' in n && n.optional && isUndef(o)) return UNDEF;
        return this.member(o, key);
      }
      case 'CallExpression':
      case 'OptionalCallExpression':
        return this.callExpression(n, env);
      case 'NewExpression':
        return this.newExpression(n, env);
      case 'UnaryExpression':
        return this.unary(n, env);
      case 'BinaryExpression':
        return this.binary(n, env);
      case 'LogicalExpression': {
        const l = this.value(n.left, env);
        // process.env.X || 'default': the default is what the file says, so it is used.
        if (l.t === 'env') return n.operator === '&&' ? l : this.value(n.right, env);
        const known = truthy(l);
        if (n.operator === '??')
          return isUndef(l) || (l.t === 'prim' && l.v === null) ? this.value(n.right, env) : l;
        if (known === undefined) return fail(LATER);
        return (n.operator === '||') === known ? l : this.value(n.right, env);
      }
      case 'ConditionalExpression': {
        const t = this.value(n.test, env);
        const known = t.t === 'env' ? false : truthy(t);
        if (known === undefined) return fail(LATER);
        return this.value(known ? n.consequent : n.alternate, env);
      }
      case 'AssignmentExpression': {
        const hint = this.varHint;
        if (n.left.type === 'Identifier') this.varHint = n.left.name;
        try {
          const right = this.value(n.right, env);
          const v =
            n.operator === '='
              ? right
              : n.operator === '+='
                ? this.plus(this.value(n.left, env), right)
                : this.math(n.operator.slice(0, -1), this.value(n.left, env), right);
          this.assign(n.left, v, env);
          return v;
        } catch (e) {
          if (e instanceof Unsupported && n.left.type === 'Identifier')
            this.assign(n.left, unknown(e.message), env);
          throw e;
        } finally {
          this.varHint = hint;
        }
      }
      case 'UpdateExpression': {
        const old = this.value(n.argument, env);
        if (old.t !== 'prim' || typeof old.v !== 'number') return fail(LATER);
        const v = prim(old.v + (n.operator === '++' ? 1 : -1));
        this.assign(n.argument, v, env);
        return n.prefix ? v : old;
      }
      case 'ImportExpression':
        return n.source.type === 'StringLiteral'
          ? this.moduleOf(n.source.value)
          : fail('This import could not be read.');
      default:
        return fail('This code could not be read.');
    }
  }

  private name(name: string, env: Env): V {
    const b = env.find(name);
    if (b) return b.value;
    switch (name) {
      case 'undefined':
        return UNDEF;
      case 'process':
      case 'Promise':
      case 'Math':
      case 'Date':
      case 'JSON':
      case 'Object':
      case 'Array':
      case 'String':
      case 'Number':
      case 'Buffer':
      case 'console':
      case 'crypto':
      case 'require':
      case 'parseInt':
      case 'parseFloat':
      case 'Boolean':
      case 'encodeURIComponent':
        return { t: 'ns', name };
      default:
        return unknown(`FlowTest does not know what "${name}" is.`);
    }
  }

  private str(s: string): V {
    if (s.length > MAX_TEXT) fail('A text here is too long.');
    this.tick(Math.ceil(s.length / 100));
    return prim(s);
  }
  private items(v: Extract<V, { t: 'arr' }>): V {
    if (v.items.length > MAX_ITEMS) fail('A list here is too long.');
    this.tick(v.items.length);
    return v;
  }
  private list(v: V): V[] {
    if (v.t === 'arr') return v.items;
    if (v.t === 'prim' && typeof v.v === 'string') return [...v.v].map(prim);
    return fail(
      v.t === 'unknown' ? v.why : 'What to go through is only known while the test runs.',
    );
  }

  private args(list: readonly (T.Node | null)[], env: Env): V[] {
    const out: V[] = [];
    for (const x of list) {
      if (!x) out.push(UNDEF);
      else if (x.type === 'SpreadElement')
        out.push(...this.list(this.value(x.argument, env)).slice(0, MAX_ITEMS));
      else out.push(this.value(x, env));
    }
    return out;
  }

  private object(n: T.ObjectExpression, env: Env): V {
    const m = new Map<string, V>();
    const self: ObjV = { t: 'obj', m };
    for (const p of n.properties) {
      if (p.type === 'SpreadElement') {
        const v = this.lazy(() => this.value(p.argument, env));
        if (v.t === 'obj') for (const [k, x] of v.m) m.set(k, x);
        this.tick(m.size);
      } else if (p.type === 'ObjectMethod')
        m.set(this.key(p.key, p.computed, env), this.fn(p, env, self));
      else
        m.set(
          this.key(p.key, p.computed, env),
          this.lazy(() => this.value(p.value, env)),
        );
    }
    return self;
  }

  private assign(to: T.Node, v: V, env: Env): void {
    if (to.type === 'TSNonNullExpression' || to.type === 'TSAsExpression')
      return this.assign(to.expression, v, env);
    if (to.type === 'Identifier') {
      const b = env.find(to.name);
      if (b) b.value = this.settled(v, b.dyn);
      else env.declare(to.name, v, this.dyn);
      return;
    }
    if (to.type === 'MemberExpression') {
      const o = this.value(to.object, env);
      const key = this.key(to.property, to.computed, env);
      if (o.t === 'obj') o.m.set(key, this.settled(v, 0));
      else if (o.t === 'arr' && /^\d{1,4}$/.test(key)) {
        if (Number(key) >= MAX_ITEMS) fail('A list here is too long.');
        o.items[Number(key)] = this.settled(v, 0);
      } else if (o.t !== 'ns') fail('This value could not be changed.');
      return;
    }
    if (to.type === 'ObjectPattern' || to.type === 'ArrayPattern') {
      // Names already declared: read into a scratch block, then copy over.
      const scratch = new Env();
      this.bind(to, v, scratch);
      const ids =
        to.type === 'ArrayPattern'
          ? to.elements
          : to.properties.map((p) => (p.type === 'RestElement' ? p.argument : p.value));
      for (const id of ids)
        if (id?.type === 'Identifier') this.assign(id, scratch.find(id.name)?.value ?? UNDEF, env);
      return;
    }
    fail('This value could not be changed.');
  }
  /** Set inside an If that only the running test can decide, so afterwards nobody knows it. */
  private settled(v: V, madeAt: number): V {
    return this.dyn > madeAt
      ? unknown('This value is set inside an "if", so it is only known while the test runs.')
      : v;
  }

  private unary(n: T.UnaryExpression, env: Env): V {
    const v = this.value(n.argument, env);
    if (n.operator === '!') {
      if (v.t === 'read' || v.t === 'cond') return { ...v, not: !v.not };
      const known = v.t === 'env' ? undefined : truthy(v);
      return known === undefined ? fail(v.t === 'unknown' ? v.why : LATER) : prim(!known);
    }
    if (n.operator === 'void') return UNDEF;
    if (n.operator === 'typeof') return v.t === 'prim' ? prim(typeof v.v) : fail(LATER);
    if (v.t === 'prim' && typeof v.v === 'number' && n.operator === '-') return prim(-v.v);
    if (n.operator === '+' && v.t === 'prim') return prim(Number(v.v));
    return fail(LATER);
  }

  private binary(n: T.BinaryExpression, env: Env): V {
    if (n.left.type === 'PrivateName') return fail('This code could not be read.');
    const l = this.value(n.left, env);
    const r = this.value(n.right, env);
    if (n.operator === '+') return this.plus(l, r);
    if (l.t === 'read' && l.what === 'count' && r.t === 'prim') {
      const some = (n.operator === '>' && r.v === 0) || (n.operator === '>=' && r.v === 1);
      const differs = (n.operator === '!==' || n.operator === '!=') && r.v === 0;
      const none = (n.operator === '===' || n.operator === '==') && r.v === 0;
      if (some || differs) return l;
      if (none) return { ...l, not: true };
    }
    if (
      n.operator === '===' ||
      n.operator === '==' ||
      n.operator === '!==' ||
      n.operator === '!='
    ) {
      const eq = same(l, r);
      if (eq === undefined) return fail(LATER);
      return prim(n.operator.startsWith('!') ? !eq : eq);
    }
    return this.math(n.operator, l, r);
  }
  private plus(l: V, r: V): V {
    if (l.t === 'prim' && r.t === 'prim' && typeof l.v === 'number' && typeof r.v === 'number')
      return prim(l.v + r.v);
    const made = l.t === 'gen' ? l : r.t === 'gen' ? r : undefined;
    const other = made === l ? r : l;
    const spec = made && this.gens.get(made.name);
    if (made && spec && other.t === 'prim' && typeof other.v === 'number') {
      if (spec.kind !== 'number') return fail(LATER);
      return this.number((spec.min ?? 0) + other.v, (spec.max ?? 0) + other.v);
    }
    return this.str(this.text(l) + this.text(r));
  }
  private number(min: number, max: number): V {
    return {
      t: 'gen',
      name: this.gen(this.varHint || 'number', {
        kind: 'number',
        min: Math.round(min),
        max: Math.max(Math.round(min), Math.round(max)),
      }),
    };
  }
  private math(op: string, l: V, r: V): V {
    const rand = l.t === 'rand' ? r : r.t === 'rand' ? l : undefined;
    if (op === '*' && rand?.t === 'prim' && typeof rand.v === 'number')
      return this.number(0, rand.v - 1);
    if (l.t !== 'prim' || r.t !== 'prim') {
      const bad = l.t === 'unknown' ? l : r.t === 'unknown' ? r : undefined;
      return fail(bad ? bad.why : LATER);
    }
    const a = Number(l.v);
    const b = Number(r.v);
    switch (op) {
      case '-':
        return prim(a - b);
      case '*':
        return prim(a * b);
      case '/':
        return prim(a / b);
      case '%':
        return prim(a % b);
      case '<':
        return prim(a < b);
      case '>':
        return prim(a > b);
      case '<=':
        return prim(a <= b);
      case '>=':
        return prim(a >= b);
      default:
        return fail('This code could not be read.');
    }
  }

  private member(o: V, key: string): V {
    switch (o.t) {
      case 'obj': {
        const own = o.m.get(key);
        if (own) return own;
        return this.method(o.cls, key, o) ?? UNDEF;
      }
      case 'class':
        return this.method(o, key, o, true) ?? UNDEF;
      case 'module':
        return o.get(key);
      case 'arr':
        if (key === 'length') return prim(o.items.length);
        return /^\d+$/.test(key) ? (o.items[Number(key)] ?? UNDEF) : this.bound(o, key);
      case 'prim':
        if (typeof o.v === 'string') {
          if (key === 'length') return o.v.includes('{{') ? fail(LATER) : prim(o.v.length);
          if (/^\d+$/.test(key)) return prim(o.v[Number(key)]);
          return this.bound(o, key);
        }
        if (o.v === undefined || o.v === null)
          return fail(`"${key}" is read from a value that is not there.`);
        return this.bound(o, key);
      case 'page':
        if (key === 'keyboard') return { t: 'keyboard' };
        if (key === 'request') return { t: 'request' };
        if (key === 'mouse' || key === 'touchscreen')
          return unknown('FlowTest works on elements, not on places on the screen.');
        return this.bound(o, key);
      case 'context':
        return key === 'request' ? { t: 'request' } : this.bound(o, key);
      case 'json':
        return key === 'length'
          ? fail('FlowTest checks the size of a list with "has a number of items".')
          : jsonAt(o, key);
      case 'faker':
        return { t: 'faker', path: [...o.path, key] };
      case 'expect':
        return this.bound(o, key);
      case 'expectation':
        if (key === 'not') return { ...o, not: !o.not };
        if (key === 'resolves') return o;
        return this.bound(o, key);
      case 'test':
        if (key === 'expect') return { t: 'expect' };
        if (key === 'describe') return { t: 'ns', name: 'describe' };
        return this.bound(o, key);
      case 'ns':
        if (o.name === 'process' && key === 'env') return { t: 'ns', name: 'env' };
        if (o.name === 'process')
          return unknown('This is only known on the computer that runs the test.');
        if (o.name === 'env') return { t: 'env', name: key };
        return { t: 'ns', name: `${o.name}.${key}` };
      case 'unknown':
        return fail(o.why);
      case 'testInfo':
        return this.bound(o, key);
      default:
        return this.bound(o, key);
    }
  }
  private bound(self: V, name: string): V {
    return { t: 'native', call: (args) => this.invoke(self, name, args) };
  }

  private newExpression(n: T.NewExpression, env: Env): V {
    const c = this.value(n.callee, env);
    const args = this.args(n.arguments, env);
    if (c.t === 'class') return this.construct(c, args);
    if (c.t === 'ns' && c.name === 'Date' && !args.length) return { t: 'ns', name: 'now' };
    if (n.callee.type === 'Identifier' && n.callee.name === 'RegExp') {
      const [s, f] = args;
      if (s?.t === 'regex') return s;
      return { t: 'regex', source: this.text(s ?? UNDEF), flags: f ? this.text(f) : '' };
    }
    if (n.callee.type === 'Identifier' && n.callee.name === 'URL')
      return this.str(this.text(args[0] ?? UNDEF));
    return fail(c.t === 'unknown' ? c.why : 'This object could not be read.');
  }

  private callExpression(n: T.CallExpression | T.OptionalCallExpression, env: Env): V {
    const c = n.callee;
    if (c.type === 'Super')
      return this.call(env.find('super call')?.value ?? UNDEF, this.args(n.arguments, env));
    if (c.type === 'Import') {
      const x = n.arguments[0];
      return x?.type === 'StringLiteral'
        ? this.moduleOf(x.value)
        : fail('This import could not be read.');
    }
    const f = this.value(c, env);
    if ('optional' in n && n.optional && isUndef(f)) return UNDEF;
    if (f.t === 'test') return this.registerTest(f, this.args(n.arguments, env), n, false);
    if (f.t === 'ns' && f.name.startsWith('describe'))
      return this.describe(f.name, this.args(n.arguments, env));
    if (f.t === 'ns' && f.name.startsWith('console')) return UNDEF;
    const args = this.args(n.arguments, env);
    if (f.t === 'expect') return { t: 'expectation', subject: args[0] ?? UNDEF, not: false };
    if (f.t === 'ns') return this.builtin(f.name, args);
    if (f.t === 'faker') return this.faker(f.path, args);
    if (f.t === 'unknown' && !this.current && /dotenv/.test(f.why)) return UNDEF;
    if (isUndef(f)) return fail('This function was not found in these files.');
    return this.call(f, args);
  }

  // ---- the test object ----
  private registerTest(t: Extract<V, { t: 'test' }>, args: V[], n: T.Node, skipped: boolean): V {
    const body = args[args.length - 1];
    const title = args[0];
    if (this.current) return fail('A test inside a test could not be read.');
    if (body?.t !== 'fn' || !title) return fail('This test has no steps that could be read.');
    if (this.tests.length >= MAX_TESTS)
      throw new TooMuch('These files hold more than 500 tests. Import fewer at a time.');
    const tags = args.length > 2 ? this.tagsOf(args[1]) : [];
    this.tests.push({
      title: this.text(title),
      scope: this.scope,
      file: this.file,
      line: n.loc?.start.line ?? 0,
      skipped,
      tags,
      body,
      layers: t.layers,
    });
    return UNDEF;
  }
  private tagsOf(details: V | undefined): string[] {
    const tag = field(details, 'tag');
    if (tag.t === 'arr') return tag.items.map((x) => this.text(x));
    return isUndef(tag) ? [] : [this.text(tag)];
  }
  private describe(name: string, args: V[]): V {
    if (name === 'describe.configure') return UNDEF;
    const body = args[args.length - 1];
    if (body?.t !== 'fn') return fail('This group of tests could not be read.');
    const before = this.scope;
    this.scope = {
      title: args.length > 1 ? this.text(args[0]!) : '',
      parent: before,
      skipped: /skip|fixme/.test(name),
      tags: args.length > 2 ? this.tagsOf(args[1]) : [],
      hooks: [],
    };
    try {
      this.callFn(body, []);
    } finally {
      this.scope = before;
    }
    return UNDEF;
  }

  private onTest(t: Extract<V, { t: 'test' }>, name: string, args: V[]): V {
    const last = args[args.length - 1];
    switch (name) {
      case 'extend': {
        const layer = args[0];
        return {
          t: 'test',
          layers: [...t.layers, layer?.t === 'obj' ? layer.m : new Map<string, V>()],
        };
      }
      case 'only':
      case 'fail':
        if (last?.t === 'fn') return this.registerTest(t, args, this.at!, false);
        return UNDEF;
      case 'skip':
      case 'fixme': {
        if (last?.t === 'fn' && args.length > 1) return this.registerTest(t, args, this.at!, true);
        const when = args[0];
        const known = !when ? true : truthy(when);
        if (known === undefined || when?.t === 'fn')
          this.changed('The test is skipped only in some cases there. Here it always runs.');
        else if (known && this.current) this.current.skipped = true;
        else if (known) this.scope.skipped = true;
        return UNDEF;
      }
      case 'beforeAll':
      case 'beforeEach':
      case 'afterEach':
      case 'afterAll':
        if (last?.t === 'fn')
          this.scope.hooks.push({ when: name, fn: last, node: this.at!, file: this.file });
        return UNDEF;
      case 'step':
        return last ? this.call(last, []) : UNDEF;
      case 'use':
        this.changed(
          'Settings such as the sign-in state, screen size or address are not imported. Set them on the environment or the run.',
        );
        return UNDEF;
      case 'info':
        return { t: 'testInfo' };
      case 'slow':
      case 'setTimeout':
        return UNDEF;
      default:
        return fail(`"test.${name}" could not be read.`);
    }
  }

  // ---- everything else that can be called ----
  private invoke(self: V, name: string, args: V[]): V {
    this.tick();
    const plainPromise = name === 'then' || name === 'catch' || name === 'finally';
    if (plainPromise && self.t !== 'obj') {
      if (name === 'catch') {
        this.changed('This step must work in FlowTest; what "catch" does is left out.');
        return self;
      }
      return args[0] ? this.call(args[0], name === 'then' ? [self] : []) : self;
    }
    switch (self.t) {
      case 'page':
        if (name === 'locator' || name !== 'mouse') return onPage(this, name, args);
        break;
      case 'loc':
        if (name === 'page') return { t: 'page' };
        return onLocator(this, self.loc, name, args);
      case 'frame':
        return onFrame(this, self, name, args);
      case 'keyboard':
        return onKeyboard(this, name, args);
      case 'request':
        return onRequest(this, name, args);
      case 'response':
        return onResponse(this, self, name);
      case 'test':
        return this.onTest(self, name, args);
      case 'testInfo':
        return UNDEF;
      case 'browser':
      case 'context':
        if (name === 'newContext') return { t: 'context' };
        if (name === 'newPage')
          return this.current?.entries.length
            ? fail('FlowTest works in one browser tab and cannot open a second one.')
            : { t: 'page' };
        if (name === 'close') return UNDEF;
        if (name === 'pages') return { t: 'arr', items: [{ t: 'page' }] };
        if (name === 'waitForEvent')
          return fail('FlowTest works in one browser tab and cannot follow a new tab or window.');
        return fail(`FlowTest cannot change the browser with "${name}".`);
      case 'expect':
        if (name === 'poll') {
          const f = args[0];
          return { t: 'expectation', subject: f ? this.call(f, []) : UNDEF, not: false };
        }
        if (name === 'soft') {
          this.changed('A soft check stops the test in FlowTest when it fails.');
          return { t: 'expectation', subject: args[0] ?? UNDEF, not: false };
        }
        if (name === 'configure') return self;
        return unknown('This kind of comparison could not be read.');
      case 'expectation':
        if (name === 'toPass') {
          if (self.subject.t === 'fn') this.call(self.subject, []);
          return UNDEF;
        }
        return onExpect(this, self.subject, name, args, self.not);
      case 'download':
        if (name === 'suggestedFilename') return { t: 'downloadName', of: self };
        if (name === 'saveAs' || name === 'delete') return UNDEF;
        return unknown('FlowTest cannot look inside a downloaded file yet.');
      case 'arr':
        return this.onList(self, name, args);
      case 'prim':
        return this.onText(self, name, args);
      case 'gen':
      case 'rand':
        // toString(36), slice and so on still give a value that is new on every run.
        return self;
      case 'read':
        if (name === 'trim') return self;
        if (name === 'includes') return includes(this, self, args[0]);
        return fail(
          'FlowTest cannot change a text it read from the page. An "Extract text" step can cut a part out.',
        );
      case 'env':
        return name === 'trim' ? self : fail(LATER);
      case 'status':
      case 'ok':
      case 'json':
      case 'downloadName':
      case 'cond':
        return fail(LATER);
      case 'ns':
        if (self.name === 'now') return this.now(name);
        break;
      case 'unknown':
        return fail(self.why);
    }
    return fail(`FlowTest has no step for "${name}".`);
  }

  private now(name: string): V {
    if (name === 'getTime' || name === 'valueOf')
      return { t: 'gen', name: this.gen(this.varHint || 'time', { kind: 'timestamp' }) };
    return fail('FlowTest makes dates with a "Generate value" step. Add one here.');
  }

  private builtin(name: string, args: V[]): V {
    const [a, b] = args;
    switch (name) {
      case 'Promise.all':
      case 'Promise.allSettled':
      case 'Promise.race':
      case 'Array.from':
        return a?.t === 'arr' ? a : fail(LATER);
      case 'Promise.resolve':
        return a ?? UNDEF;
      case 'Math.random':
        return { t: 'rand' };
      case 'Math.floor':
      case 'Math.round':
      case 'Math.ceil':
      case 'Math.trunc': {
        if (a?.t === 'gen') return a;
        if (a?.t !== 'prim') return fail(LATER);
        const n = Number(a.v);
        return prim(
          name === 'Math.floor'
            ? Math.floor(n)
            : name === 'Math.round'
              ? Math.round(n)
              : name === 'Math.ceil'
                ? Math.ceil(n)
                : Math.trunc(n),
        );
      }
      case 'Date.now':
        return this.now('getTime');
      case 'crypto.randomUUID':
        return { t: 'gen', name: this.gen(this.varHint || 'id', { kind: 'uuid' }) };
      case 'JSON.stringify':
        return this.str(toJson(this, a ?? UNDEF));
      case 'Object.keys':
      case 'Object.values':
      case 'Object.entries': {
        if (a?.t !== 'obj') return fail(LATER);
        const all = [...a.m];
        return {
          t: 'arr',
          items: name.endsWith('keys')
            ? all.map(([k]) => prim(k))
            : name.endsWith('values')
              ? all.map(([, v]) => v)
              : all.map(([k, v]): V => ({ t: 'arr', items: [prim(k), v] })),
        };
      }
      case 'String':
      case 'encodeURIComponent': {
        const s = this.text(a ?? UNDEF);
        return prim(name === 'String' || s.includes('{{') ? s : encodeURIComponent(s));
      }
      case 'Number':
      case 'parseInt':
      case 'Number.parseInt':
      case 'parseFloat':
        if (a?.t === 'gen') return a;
        if (a?.t !== 'prim')
          return fail('FlowTest cannot count with a value it read from the page.');
        return prim(/parseInt/.test(name) ? parseInt(String(a.v), 10) : Number(a.v));
      case 'Boolean': {
        const known = truthy(a ?? UNDEF);
        return known === undefined ? fail(LATER) : prim(known);
      }
      case 'Buffer.from':
        // Only text files can be written in a test; the bytes of other files are not in the code.
        if (b && !(b.t === 'prim' && /^utf-?8$/i.test(String(b.v))))
          return unknown('The content of this file could not be read.');
        return this.str(this.text(a ?? UNDEF));
      case 'require': {
        const spec = this.text(a ?? UNDEF);
        return this.moduleOf(spec);
      }
      default:
        return fail(LATER);
    }
  }

  private faker(path: string[], args: V[]): V {
    const kind = FAKER[path.join('.')];
    if (!kind)
      return fail(
        `FlowTest cannot make a value like "faker.${path.join('.')}". A "Generate value" step can make names, emails, numbers and more.`,
      );
    const [a] = args;
    const n = (k: string) => {
      const v = field(a, k);
      return v.t === 'prim' && typeof v.v === 'number' ? Math.round(v.v) : undefined;
    };
    if (kind === 'number') {
      const max = a?.t === 'prim' && typeof a.v === 'number' ? a.v : (n('max') ?? 100_000);
      return this.number(n('min') ?? 0, max);
    }
    const length = a?.t === 'prim' && typeof a.v === 'number' ? a.v : n('length');
    return {
      t: 'gen',
      name: this.gen(this.varHint || kind, {
        kind,
        ...(kind === 'text' && length && length >= 1 && length <= 200 ? { length } : {}),
      }),
    };
  }

  private onList(self: Extract<V, { t: 'arr' }>, name: string, args: V[]): V {
    const [a, b] = args;
    const each = (x: V, i: number) => this.call(a ?? UNDEF, [x, prim(i)]);
    const sure = (v: V) => truthy(v) ?? fail(LATER);
    this.tick(self.items.length);
    switch (name) {
      case 'forEach':
        [...self.items].forEach(each);
        return UNDEF;
      case 'map':
        return { t: 'arr', items: [...self.items].map(each) };
      case 'filter':
        return { t: 'arr', items: [...self.items].filter((x, i) => sure(each(x, i))) };
      case 'find':
        return [...self.items].find((x, i) => sure(each(x, i))) ?? UNDEF;
      case 'push':
        if (this.dyn)
          return fail(
            'This list is changed inside an "if", so it is only known while the test runs.',
          );
        self.items.push(...args);
        this.items(self);
        return prim(self.items.length);
      case 'join':
        return this.str(self.items.map((x) => this.text(x)).join(a ? this.text(a) : ','));
      case 'slice':
        return { t: 'arr', items: self.items.slice(asNumber(a), asNumber(b)) };
      case 'concat':
        return this.items({
          t: 'arr',
          items: [...self.items, ...(a?.t === 'arr' ? a.items : args)],
        });
      case 'at':
        return self.items.at(asNumber(a) ?? 0) ?? UNDEF;
      case 'entries':
        return {
          t: 'arr',
          items: self.items.map((x, i): V => ({ t: 'arr', items: [prim(i), x] })),
        };
      case 'reverse':
        return { t: 'arr', items: [...self.items].reverse() };
      case 'includes': {
        const found = self.items.map((x) => same(x, a ?? UNDEF));
        return found.includes(true)
          ? prim(true)
          : found.includes(undefined)
            ? fail(LATER)
            : prim(false);
      }
      default:
        return fail(`What "${name}" does with this list could not be read.`);
    }
  }

  private onText(self: Extract<V, { t: 'prim' }>, name: string, args: V[]): V {
    const s = String(self.v);
    const [a, b] = args;
    if (name === 'toString') return prim(s);
    if (name === 'toFixed' && typeof self.v === 'number')
      return prim(self.v.toFixed(Math.min(20, asNumber(a) ?? 0)));
    if (name === 'concat') return this.str(s + args.map((x) => this.text(x)).join(''));
    if (s.includes('{{')) return name === 'trim' ? self : fail(LATER);
    // A pattern from the file is never run here: it could be built to take forever.
    const text = (v: V | undefined) =>
      v?.t === 'regex'
        ? fail('FlowTest does not follow text changes made with a pattern.')
        : this.text(v ?? UNDEF);
    switch (name) {
      case 'trim':
        return prim(s.trim());
      case 'toLowerCase':
        return prim(s.toLowerCase());
      case 'toUpperCase':
        return prim(s.toUpperCase());
      case 'includes':
        return prim(s.includes(text(a)));
      case 'startsWith':
        return prim(s.startsWith(text(a)));
      case 'endsWith':
        return prim(s.endsWith(text(a)));
      case 'split':
        return this.items({ t: 'arr', items: s.split(text(a)).map(prim) });
      case 'slice':
        return prim(s.slice(asNumber(a), asNumber(b)));
      case 'substring':
        return prim(s.substring(asNumber(a) ?? 0, asNumber(b)));
      case 'charAt':
        return prim(s.charAt(asNumber(a) ?? 0));
      case 'replace':
        return this.str(s.replace(text(a), () => text(b)));
      case 'replaceAll':
        return s.length * text(b).length > MAX_TEXT * 10
          ? fail('A text here is too long.')
          : this.str(s.replaceAll(text(a), () => text(b)));
      case 'repeat': {
        const n = asNumber(a) ?? 0;
        if (n < 0 || n * s.length > MAX_TEXT) return fail('A text here is too long.');
        return this.str(s.repeat(n));
      }
      case 'padStart':
      case 'padEnd': {
        const n = Math.min(MAX_TEXT, asNumber(a) ?? 0);
        const fill = b ? text(b) : ' ';
        return prim(name === 'padStart' ? s.padStart(n, fill) : s.padEnd(n, fill));
      }
      default:
        return fail(`What "${name}" does with this text could not be read.`);
    }
  }

  // ---- one test from start to end ----
  readTest(t: FoundTest): Recorder {
    const r = new Recorder([...this.gens.keys(), ...this.envNames]);
    this.current = r;
    this.dyn = 0;
    this.depth = 0;
    const scopes: Scope[] = [];
    for (let s: Scope | undefined = t.scope; s; s = s.parent) scopes.unshift(s);
    const hooks = (when: Scope['hooks'][number]['when'], list = scopes) =>
      list.flatMap((s) => s.hooks.filter((x) => x.when === when));
    const before = [...hooks('beforeAll'), ...hooks('beforeEach')];
    const inside = [...scopes].reverse();
    const after = [...hooks('afterEach', inside), ...hooks('afterAll', inside)];
    const got = new Map<string, V>();
    const layers = t.layers;
    /** Makes fixtures ready, then goes on. A fixture's code after use() runs when everything inside is done. */
    const making = new Set<string>();
    const ready = (
      names: string[],
      use: Map<string, V>,
      go: () => void,
      own?: [string, number],
    ): void => {
      const [name, ...rest] = names;
      if (name === undefined) return go();
      const next = (v: V) => {
        use.set(name, v);
        ready(rest, use, go, own);
      };
      // A fixture that asks for its own name means the one it replaces.
      let i = own?.[0] === name ? own[1] - 1 : layers.length - 1;
      while (i >= 0 && !layers[i]!.has(name)) i--;
      if (i < 0) return next(base(name));
      const id = `${name}@${String(i)}`;
      const known = got.get(id);
      if (known) return next(known);
      let f = layers[i]!.get(name)!;
      if (f.t === 'arr') f = f.items[0] ?? UNDEF;
      if (f.t !== 'fn') return next(f);
      const fn = f;
      const parts = new Map<string, V>();
      if (making.has(id)) return next(unknown(`The fixture "${name}" needs itself.`));
      making.add(id);
      const build = () => {
        let used = false;
        const useIt: V = {
          t: 'native',
          call: ([v]) => {
            if (used) return UNDEF;
            used = true;
            const depth = this.depth;
            this.depth = 0;
            got.set(id, v ?? UNDEF);
            next(v ?? UNDEF);
            this.depth = depth;
            return UNDEF;
          },
        };
        this.callFn(fn, [{ t: 'obj', m: parts }, useIt, { t: 'testInfo' }]);
        if (!used) next(unknown(`The fixture "${name}" could not be read.`));
      };
      ready(wanted(fn), parts, build, [name, i]);
    };
    const run = (fn: Fn, all: Map<string, V>) =>
      this.guard(t, () => this.callFn(fn, [{ t: 'obj', m: all }, { t: 'testInfo' }]));
    const auto = layers.flatMap((l) =>
      [...l]
        .filter(([, v]) => v.t === 'arr' && truthy(field(v.items[1], 'auto')) === true)
        .map(([k]) => k),
    );
    // As in Playwright, what a hook or the test asks for is made ready just before it runs.
    const queue = [...before.map((x) => ({ fn: x.fn, hook: x })), { fn: t.body, hook: undefined }];
    const all = new Map<string, V>();
    const go = (i: number): void => {
      const x = queue[i];
      if (!x) {
        for (const h of after)
          ready(wanted(h.fn), all, () => this.hook(h, () => run(h.fn, all), r));
        return;
      }
      ready(wanted(x.fn), all, () => {
        if (x.hook) this.hook(x.hook, () => run(x.fn, all), r);
        else run(x.fn, all);
        go(i + 1);
      });
    };
    try {
      this.file = t.file;
      this.guard(t, () => ready(auto, all, () => go(0)));
    } finally {
      this.current = undefined;
    }
    return r;
  }
  private guard(t: FoundTest, go: () => unknown): void {
    try {
      go();
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      this.file = t.file;
      this.note('missing', e.message, t.body.node);
    }
  }
  private hook(x: Scope['hooks'][number], go: () => void, r: Recorder): void {
    const had = r.entries.length;
    go();
    if (!x.when.endsWith('All') || r.entries.length === had) return;
    this.inFile(x.file, () =>
      this.note(
        'changed',
        x.when === 'beforeAll'
          ? 'This ran once before all tests. Here it runs at the start of every test.'
          : 'This ran once after all tests. Here it runs at the end of every test.',
        x.node,
      ),
    );
  }
}

/** The fixtures Playwright itself hands to a test. */
function base(name: string): V {
  switch (name) {
    case 'page':
    case 'context':
    case 'browser':
    case 'request':
      return { t: name };
    case 'baseURL':
      return prim('{{baseUrl}}');
    case 'browserName':
      return prim('chromium');
    case 'isMobile':
    case 'hasTouch':
      return prim(false);
    default:
      return unknown(
        `The fixture "${name}" is not in the files you chose. Add the file that makes it and import again.`,
      );
  }
}
/** The fixtures a test or hook asks for: the names inside its first ({ page, ... }). */
function wanted(f: Fn): string[] {
  const p = f.node.params[0];
  if (p?.type !== 'ObjectPattern') return [];
  return p.properties.flatMap((x) =>
    x.type === 'ObjectProperty' && x.key.type === 'Identifier' ? [x.key.name] : [],
  );
}

const nameOf = (x: T.Identifier | T.StringLiteral) => (x.type === 'Identifier' ? x.name : x.value);
const keyName = (k: T.Node) =>
  k.type === 'Identifier' ? k.name : k.type === 'StringLiteral' ? k.value : '';
const isUndef = (v: V) => v.t === 'prim' && v.v === undefined;
const asNumber = (v: V | undefined): number | undefined => {
  if (!v || isUndef(v)) return undefined;
  return v.t === 'prim' && typeof v.v === 'number' ? v.v : fail(LATER);
};

/** True or false when the file alone decides it; undefined when only the running test knows. */
function truthy(v: V): boolean | undefined {
  switch (v.t) {
    case 'prim':
      return typeof v.v === 'string' && v.v.includes('{{') ? undefined : !!v.v;
    case 'read':
    case 'cond':
    case 'env':
    case 'gen':
    case 'rand':
    case 'json':
    case 'ok':
    case 'status':
    case 'downloadName':
    case 'unknown':
      return undefined;
    default:
      return true;
  }
}
function same(a: V, b: V): boolean | undefined {
  if (a.t !== 'prim' || b.t !== 'prim') return a === b ? true : undefined;
  if ([a, b].some((x) => typeof x.v === 'string' && x.v.includes('{{'))) return undefined;
  return a.v === b.v;
}
