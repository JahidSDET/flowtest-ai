'use client';
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { t } from '@/lib/i18n';

/** What a click on a value can add as a check. */
export type ValueCheck = { path: string; value: unknown; kind: 'exists' | 'equals' };

const PAGE = 100;
const IDENT = /^[A-Za-z_$][\w$]*$/;

const childPath = (path: string, key: string | number) =>
  typeof key === 'number'
    ? `${path}[${key}]`
    : IDENT.test(key)
      ? `${path}.${key}`
      : `${path}['${key.replace(/'/g, '')}']`;

const isContainer = (v: unknown): v is Record<string, unknown> | unknown[] =>
  typeof v === 'object' && v !== null;

function Scalar({ value }: { value: unknown }) {
  if (typeof value === 'string')
    return <span className="text-emerald-700 dark:text-emerald-400">{JSON.stringify(value)}</span>;
  if (typeof value === 'number')
    return <span className="text-sky-700 dark:text-sky-400">{String(value)}</span>;
  if (typeof value === 'boolean')
    return <span className="text-amber-700 dark:text-amber-400">{String(value)}</span>;
  return <span className="text-muted">null</span>;
}

function Node({
  name,
  value,
  path,
  depth,
  open,
  onCheck,
}: {
  name: string | undefined;
  value: unknown;
  path: string;
  depth: number;
  open: boolean;
  onCheck?: ((c: ValueCheck) => void) | undefined;
}) {
  const [mine, setMine] = useState<boolean>();
  const [shown, setShown] = useState(PAGE);
  const expanded = mine ?? (open || depth < 2);
  const label =
    name === undefined ? null : (
      <span className="text-violet-700 dark:text-violet-300">
        {/^\d+$/.test(name) && path.endsWith(`[${name}]`) ? name : `"${name}"`}
        <span className="text-muted">: </span>
      </span>
    );
  if (!isContainer(value)) {
    const clickable = onCheck && path !== '$';
    return (
      <div className="group flex flex-wrap items-baseline gap-x-1 pl-4">
        {label}
        <Scalar value={value} />
        {clickable && (
          <span className="invisible ml-2 inline-flex gap-1 text-[11px] group-hover:visible group-focus-within:visible">
            <button
              type="button"
              className="rounded border border-border px-1.5 hover:bg-soft"
              onClick={() => onCheck({ path, value, kind: 'exists' })}
            >
              {t('resp.checkExists')}
            </button>
            <button
              type="button"
              className="rounded border border-border px-1.5 hover:bg-soft"
              onClick={() => onCheck({ path, value, kind: 'equals' })}
            >
              {t('resp.checkEquals', { value: JSON.stringify(value).slice(0, 24) })}
            </button>
          </span>
        )}
      </div>
    );
  }
  const isArray = Array.isArray(value);
  const entries: [string | number, unknown][] = isArray
    ? value.map((v, i) => [i, v])
    : Object.entries(value);
  const [openB, closeB] = isArray ? ['[', ']'] : ['{', '}'];
  const summary = `${entries.length} ${isArray ? 'items' : entries.length === 1 ? 'key' : 'keys'}`;
  return (
    <div className="pl-4">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setMine(!expanded)}
        className="-ml-4 inline-flex items-baseline gap-0.5 text-left hover:bg-soft"
      >
        {expanded ? (
          <ChevronDown aria-hidden className="size-3 self-center" />
        ) : (
          <ChevronRight aria-hidden className="size-3 self-center" />
        )}
        {label}
        <span className="text-muted">
          {openB}
          {!expanded && ` ${summary} ${closeB}`}
        </span>
      </button>
      {expanded && (
        <>
          {entries.slice(0, shown).map(([k, v]) => (
            <Node
              key={String(k)}
              name={String(k)}
              value={v}
              path={childPath(path, k)}
              depth={depth + 1}
              open={open}
              onCheck={onCheck}
            />
          ))}
          {entries.length > shown && (
            <button
              type="button"
              className="pl-4 text-xs underline"
              onClick={() => setShown(shown + PAGE)}
            >
              {t('resp.showMore', { n: String(entries.length - shown) })}
            </button>
          )}
          <div className="text-muted">{closeB}</div>
        </>
      )}
    </div>
  );
}

/** Pretty JSON with colors, folding and a copy button. A click on a value can add a check for it. */
export function JsonViewer({
  text,
  truncated,
  onCheck,
}: {
  text: string;
  truncated?: boolean;
  onCheck?: ((c: ValueCheck) => void) | undefined;
}) {
  const [all, setAll] = useState<boolean>();
  const [copied, setCopied] = useState(false);
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(text) as unknown };
    } catch {
      return { ok: false as const };
    }
  }, [text]);
  const copyText = parsed.ok ? JSON.stringify(parsed.value, null, 2) : text;
  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the browser refused; selecting the text by hand still works */
    }
  }
  if (!text) return <p className="text-sm text-muted">{t('resp.empty')}</p>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-soft"
          onClick={copy}
        >
          <Copy aria-hidden className="size-3" />
          {copied ? t('resp.copied') : t('resp.copy')}
        </button>
        {parsed.ok && (
          <>
            <button
              type="button"
              className="rounded border border-border px-2 py-1 hover:bg-soft"
              onClick={() => setAll(true)}
            >
              {t('resp.expandAll')}
            </button>
            <button
              type="button"
              className="rounded border border-border px-2 py-1 hover:bg-soft"
              onClick={() => setAll(false)}
            >
              {t('resp.collapseAll')}
            </button>
            {onCheck && <span className="text-muted">{t('resp.clickHint')}</span>}
          </>
        )}
      </div>
      {parsed.ok ? (
        <div
          // Changing the key resets every fold when Expand all / Collapse all is pressed.
          key={String(all)}
          className="max-h-[32rem] overflow-auto rounded bg-surface p-2 font-mono text-xs leading-5"
        >
          <Node
            name={undefined}
            value={parsed.value}
            path="$"
            depth={0}
            open={all === true}
            onCheck={onCheck}
          />
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">{t('resp.notJson')}</p>
          <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded bg-surface p-2 font-mono text-xs">
            {text}
          </pre>
        </>
      )}
      {truncated && <p className="text-xs text-muted">… {t('api.truncated')}</p>}
    </div>
  );
}
