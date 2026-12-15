'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { matchesQuery, paletteActions, projectIdFromPath } from '@/lib/palette';
import { useCan } from '@/lib/session';

type Row = { key: string; title: string; hint: string; href: string };

/** Ctrl+K (or Cmd+K): search projects, tests and step groups, and run common actions. */
export function CommandPalette() {
  const router = useRouter();
  const path = usePathname();
  const isAdmin = useCan('org.settings');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const listId = useId();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => {
          if (!o) opener.current = document.activeElement as HTMLElement | null;
          return !o;
        });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) input.current?.focus();
    else {
      setQuery('');
      setDebounced('');
      opener.current?.focus?.();
    }
  }, [open]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 200);
    return () => clearTimeout(id);
  }, [query]);

  const search = useQuery({
    queryKey: ['search', debounced],
    enabled: open && debounced.length > 0,
    queryFn: async () =>
      (await api.GET('/api/v1/search', { params: { query: { q: debounced } } })).data?.items ?? [],
  });

  const rows = useMemo<Row[]>(() => {
    const actions = paletteActions(projectIdFromPath(path))
      .filter((a) => !a.adminOnly || isAdmin)
      .filter((a) => matchesQuery(`${t(a.label)} ${a.keywords ?? ''}`, query))
      .map((a) => ({ key: a.id, title: t(a.label), hint: t('palette.action'), href: a.href }));
    // Results of an older query are not shown while the new one is still being typed or fetched.
    const fresh = debounced.length > 0 && debounced === query.trim();
    const found = (fresh ? (search.data ?? []) : []).map((r): Row => {
      const href =
        r.kind === 'project'
          ? `/projects/${r.id}`
          : r.kind === 'test'
            ? `/projects/${r.projectId}/tests/${r.id}`
            : `/projects/${r.projectId}/step-groups/${r.id}`;
      return {
        key: `${r.kind}-${r.id}`,
        title: r.title,
        hint: `${t(`palette.kind.${r.kind}`)}${r.subtitle ? ` · ${r.subtitle}` : ''}`,
        href,
      };
    });
    return [...found, ...actions];
  }, [path, isAdmin, query, debounced, search.data]);

  useEffect(() => setActive(0), [rows.length, query]);
  useEffect(() => setOpen(false), [path]);

  if (!open) return null;
  const go = (r: Row | undefined) => {
    if (!r) return;
    setOpen(false);
    router.push(r.href);
  };
  const searching = debounced.length > 0 && search.isFetching;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[15vh]"
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.title')}
        className="w-full max-w-xl overflow-hidden rounded-lg border border-border bg-surface shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, rows.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(rows[active]);
          }
        }}
      >
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
          aria-label={t('palette.title')}
          placeholder={t('palette.placeholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full border-b border-border bg-surface px-4 py-3 text-sm"
        />
        <ul id={listId} role="listbox" className="max-h-80 overflow-y-auto p-1">
          {rows.map((r, i) => (
            <li
              key={r.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(r)}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm ${i === active ? 'bg-background' : ''}`}
            >
              <span>{r.title}</span>
              <span className="truncate text-xs text-muted">{r.hint}</span>
            </li>
          ))}
          {rows.length === 0 && (
            <li className="px-3 py-4 text-sm text-muted">
              {searching ? t('common.loading') : t('palette.none')}
            </li>
          )}
        </ul>
        <p className="border-t border-border px-4 py-2 text-xs text-muted">{t('palette.keys')}</p>
      </div>
    </div>
  );
}
