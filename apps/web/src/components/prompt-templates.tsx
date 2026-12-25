'use client';
import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BROWSER_NAMES } from '@flowtest/contracts';
import { browserLabel } from '@/components/browser-select';
import { Command } from '@/components/connect-claude';
import { Card, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { useDataTables, useEnvironments, useSuites } from '@/lib/library';
import {
  CHECKS,
  DEPTH_COUNT,
  buildOneTestPrompt,
  buildSuitePrompt,
  emptyCommon,
  looksLikeSecret,
  type Depth,
  type OneTestForm,
  type PromptCommon,
  type SuiteForm,
} from '@/lib/prompt-templates';

const selectClass = 'w-full rounded-control border border-border bg-surface px-3 py-2 text-sm';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{label}</legend>
      {children}
    </fieldset>
  );
}

function Choice<T extends string>({
  name,
  value,
  onChange,
  options,
}: {
  name: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {options.map((o) => (
        <label key={o.value} className="flex min-h-6 items-center gap-2 text-sm">
          <input
            type="radio"
            className="size-6"
            name={name}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex min-h-6 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-6"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

function useUiProjects() {
  return useQuery({
    queryKey: ['prompt-projects'],
    queryFn: async () =>
      (await api.GET('/api/v1/projects', { params: { query: { status: 'active' } } })).data
        ?.items ?? [],
  });
}

const PHONES = [
  ['iphone-17', 'runs.viewport.iphone-17'],
  ['pixel-10', 'runs.viewport.pixel-10'],
] as const;

/** The fields both cards share, then the less used ones under "More options". */
function Shared<T extends PromptCommon>({
  form,
  set,
  id,
  suiteLabel,
  suiteHint,
  children,
}: {
  form: T;
  set: (patch: Partial<PromptCommon>) => void;
  id: string;
  suiteLabel: string;
  suiteHint: string;
  children?: ReactNode;
}) {
  const projects = useUiProjects().data ?? [];
  const project = projects.find((p) => p.name === form.project);
  const projectId = project?.id ?? '';
  const envs = useEnvironments(projectId).data ?? [];
  const suites = useSuites(projectId).data ?? [];
  const tables = useDataTables(projectId).data ?? [];
  const uiProjects = projects.filter((p) => p.kind === 'UI');
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={`${id}-project`} className="block text-sm font-medium">
            {t('pt.project')}
          </label>
          <select
            id={`${id}-project`}
            className={selectClass}
            value={form.project}
            onChange={(e) =>
              set({ project: e.target.value, environment: '', suite: '', tableName: '' })
            }
          >
            <option value="">{t('pt.choose')}</option>
            {uiProjects.map((p) => (
              <option key={p.id} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-env`} className="block text-sm font-medium">
            {t('pt.environment')}
          </label>
          <select
            id={`${id}-env`}
            className={selectClass}
            value={form.environment}
            onChange={(e) => set({ environment: e.target.value })}
          >
            <option value="">{t('pt.default')}</option>
            {envs.map((e) => (
              <option key={e.id} value={e.name}>
                {e.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-1">
        <Field
          label={suiteLabel}
          hint={suiteHint}
          id={`${id}-suite`}
          list={`${id}-suites`}
          value={form.suite}
          maxLength={120}
          onChange={(e) => set({ suite: e.target.value })}
        />
        <datalist id={`${id}-suites`}>
          {suites.map((s) => (
            <option key={s.id} value={s.name} />
          ))}
        </datalist>
      </div>
      {children}
      <Row label={t('pt.signIn')}>
        <Choice
          name={`${id}-signin`}
          value={form.signIn}
          onChange={(v) => set({ signIn: v })}
          options={[
            { value: 'saved', label: t('pt.signIn.saved') },
            { value: 'own', label: t('pt.signIn.own') },
            { value: 'none', label: t('pt.signIn.none') },
          ]}
        />
        <p className="text-xs text-muted">{t('pt.signInHint')}</p>
      </Row>
      <div className="space-y-1">
        <label htmlFor={`${id}-data`} className="block text-sm font-medium">
          {t('pt.data')}
        </label>
        <select
          id={`${id}-data`}
          className={selectClass}
          value={form.testData}
          onChange={(e) => set({ testData: e.target.value as PromptCommon['testData'] })}
        >
          <option value="random">{t('pt.data.random')}</option>
          <option value="none">{t('pt.data.none')}</option>
          <option value="table">{t('pt.data.table')}</option>
          <option value="typed">{t('pt.data.typed')}</option>
        </select>
        {form.testData === 'table' && (
          <select
            aria-label={t('pt.data.table')}
            className={selectClass}
            value={form.tableName}
            onChange={(e) => set({ tableName: e.target.value })}
          >
            <option value="">{t('pt.choose')}</option>
            {tables.map((x) => (
              <option key={x.id} value={x.name}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        {form.testData === 'typed' && (
          <Field
            label={t('pt.data.typedLabel')}
            hint={t('pt.data.typedHint')}
            id={`${id}-typed`}
            value={form.typedData}
            onChange={(e) => set({ typedData: e.target.value })}
          />
        )}
      </div>
      <Row label={t('pt.whenDone')}>
        <Choice
          name={`${id}-done`}
          value={form.whenDone}
          onChange={(v) => set({ whenDone: v })}
          options={[
            { value: 'run', label: t('pt.done.run') },
            { value: 'create', label: t('pt.done.create') },
            { value: 'stable', label: t('pt.done.stable') },
          ]}
        />
      </Row>
      <div className="space-y-1">
        <label htmlFor={`${id}-notes`} className="block text-sm font-medium">
          {t('pt.notes')}
        </label>
        <textarea
          id={`${id}-notes`}
          rows={3}
          className={selectClass}
          value={form.notes}
          maxLength={2000}
          placeholder={t('pt.notesHint')}
          onChange={(e) => set({ notes: e.target.value })}
        />
        {looksLikeSecret(form.notes) && (
          <p role="alert" className="text-xs text-bad">
            {t('pt.secretWarning')}
          </p>
        )}
      </div>
      <details className="rounded-control border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">{t('pt.more')}</summary>
        <div className="mt-3 space-y-3">
          <div className="space-y-1">
            <label htmlFor={`${id}-browser`} className="block text-sm font-medium">
              {t('pt.browser')}
            </label>
            <select
              id={`${id}-browser`}
              className={selectClass}
              value={form.browser}
              onChange={(e) => set({ browser: e.target.value })}
            >
              <option value="">{t('pt.default')}</option>
              {BROWSER_NAMES.map((b) => (
                <option key={b} value={browserLabel(b)}>
                  {browserLabel(b)}
                </option>
              ))}
              {PHONES.map(([v, key]) => (
                <option key={v} value={`the phone view "${v}"`}>
                  {t(key as MessageKey)}
                </option>
              ))}
            </select>
          </div>
          <Field
            label={t('pt.tags')}
            hint={t('pt.tagsHint')}
            id={`${id}-tags`}
            value={form.tags}
            onChange={(e) => set({ tags: e.target.value })}
          />
          <Row label={t('pt.onFail')}>
            <Choice
              name={`${id}-fail`}
              value={form.onFail}
              onChange={(v) => set({ onFail: v })}
              options={[
                { value: 'fix', label: t('pt.fail.fix') },
                { value: 'tell', label: t('pt.fail.tell') },
              ]}
            />
          </Row>
          <Check
            label={t('pt.askFirst')}
            checked={form.askFirst}
            onChange={(v) => set({ askFirst: v })}
          />
          <Check
            label={t('pt.realData')}
            checked={form.keepRealDataSafe}
            onChange={(v) => set({ keepRealDataSafe: v })}
          />
          <Check
            label={t('pt.reuse')}
            checked={form.reusePages}
            onChange={(v) => set({ reusePages: v })}
          />
          <Check
            label={t('pt.cleanUp')}
            checked={form.cleanUp}
            onChange={(v) => set({ cleanUp: v })}
          />
        </div>
      </details>
    </>
  );
}

function Preview({ text }: { text: string }) {
  return (
    <div className="space-y-1">
      <h3 className="text-sm font-medium">{t('pt.preview')}</h3>
      <Command readable text={text} label={t('pt.copy')} />
      <p className="text-xs text-muted">{t('pt.noPasswords')}</p>
    </div>
  );
}

function OneTestCard() {
  const [f, setF] = useState<OneTestForm>({
    ...emptyCommon(),
    testName: '',
    page: '',
    kind: 'works',
    checks: ['pageOpens', 'success'],
    alsoCheck: '',
  });
  const patch = (p: Partial<OneTestForm>) => setF((x) => ({ ...x, ...p }));
  const text = useMemo(() => buildOneTestPrompt(f), [f]);
  return (
    <Card id="one-test" className="space-y-3">
      <h2 className="text-lg font-semibold">{t('pt.one.title')}</h2>
      <p className="text-sm text-muted">{t('pt.one.help')}</p>
      <Shared
        form={f}
        set={patch}
        id="one"
        suiteLabel={t('pt.one.suiteLabel')}
        suiteHint={t('pt.one.suiteHint')}
      >
        <Field
          label={t('pt.one.name')}
          id="one-name"
          value={f.testName}
          maxLength={120}
          placeholder={t('pt.one.nameHint')}
          onChange={(e) => patch({ testName: e.target.value })}
        />
        <Field
          label={t('pt.one.page')}
          hint={t('pt.one.pageHint')}
          id="one-page"
          value={f.page}
          onChange={(e) => patch({ page: e.target.value })}
        />
        <Row label={t('pt.one.kind')}>
          <Choice
            name="one-kind"
            value={f.kind}
            onChange={(v) => patch({ kind: v })}
            options={[
              { value: 'works', label: t('pt.kind.works') },
              { value: 'wrong', label: t('pt.kind.wrong') },
              { value: 'limits', label: t('pt.kind.limits') },
            ]}
          />
        </Row>
        <Row label={t('pt.one.checks')}>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {CHECKS.map((c) => (
              <Check
                key={c}
                label={t(`pt.check.${c}` as MessageKey)}
                checked={f.checks.includes(c)}
                onChange={(on) =>
                  patch({ checks: on ? [...f.checks, c] : f.checks.filter((x) => x !== c) })
                }
              />
            ))}
          </div>
        </Row>
        <Field
          label={t('pt.one.also')}
          id="one-also"
          value={f.alsoCheck}
          onChange={(e) => patch({ alsoCheck: e.target.value })}
        />
      </Shared>
      <Preview text={text} />
    </Card>
  );
}

function SuiteCard() {
  const [f, setF] = useState<SuiteForm>({
    ...emptyCommon(),
    basedOn: 'feature',
    subject: '',
    depth: 'standard',
    ordered: false,
    maxTests: '',
  });
  const patch = (p: Partial<SuiteForm>) => setF((x) => ({ ...x, ...p }));
  const text = useMemo(() => buildSuitePrompt(f), [f]);
  return (
    <Card id="suite" className="space-y-3">
      <h2 className="text-lg font-semibold">{t('pt.suite.title')}</h2>
      <p className="text-sm text-muted">{t('pt.suite.help')}</p>
      <Shared
        form={f}
        set={patch}
        id="suite"
        suiteLabel={t('pt.suite.nameLabel')}
        suiteHint={t('pt.suite.nameHint')}
      >
        <Row label={t('pt.suite.basedOn')}>
          <Choice
            name="suite-based"
            value={f.basedOn}
            onChange={(v) => patch({ basedOn: v })}
            options={[
              { value: 'feature', label: t('pt.based.feature') },
              { value: 'page', label: t('pt.based.page') },
            ]}
          />
        </Row>
        <Field
          label={f.basedOn === 'page' ? t('pt.suite.pages') : t('pt.suite.feature')}
          hint={f.basedOn === 'page' ? t('pt.suite.pagesHint') : t('pt.suite.featureHint')}
          id="suite-subject"
          value={f.subject}
          onChange={(e) => patch({ subject: e.target.value })}
        />
        <Row label={t('pt.suite.depth')}>
          <Choice<Depth>
            name="suite-depth"
            value={f.depth}
            onChange={(v) => patch({ depth: v })}
            options={(['basic', 'standard', 'thorough'] as const).map((d) => ({
              value: d,
              label: t(`pt.depth.${d}` as MessageKey, { n: String(DEPTH_COUNT[d]) }),
            }))}
          />
        </Row>
        <Check
          label={t('pt.suite.ordered')}
          checked={f.ordered}
          onChange={(v) => patch({ ordered: v })}
        />
        <Field
          label={t('pt.suite.max')}
          hint={t('pt.suite.maxHint')}
          id="suite-max"
          inputMode="numeric"
          value={f.maxTests}
          onChange={(e) => patch({ maxTests: e.target.value.replace(/\D/g, '').slice(0, 2) })}
        />
      </Shared>
      <Preview text={text} />
    </Card>
  );
}

export function PromptTemplates() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t('pt.intro')}</p>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <OneTestCard />
        <SuiteCard />
      </div>
    </div>
  );
}
