import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfirmationDialog } from '../src/components/ui/confirm-dialog';
import { DataTable } from '../src/components/ui/data-table';
import { EmptyState } from '../src/components/ui/empty-state';
import { StatusBadge } from '../src/components/ui/status-badge';
import { TestResultRow } from '../src/components/ui/test-result-row';
import { TestTimeline } from '../src/components/ui/test-timeline';
import { ToastProvider, useToast } from '../src/components/ui/toast';
import { StackedBars } from '../src/components/ui/bar-chart';
import { FolderTabs } from '../src/components/ui/folder-tabs';
import { MetricCard } from '../src/components/ui/metric-card';
import { RunKindBadge } from '../src/components/run-status';
import { NAV_GROUPS, navHref } from '../src/lib/nav';
import { safeUrl } from '../src/lib/safe-url';
import { timeAgo } from '../src/lib/time';

beforeAll(() => {
  // jsdom has no modal dialog support; behave like a browser enough for open/close.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(cleanup);

const XSS = [
  '<img src=x onerror=alert(1)>',
  '<script>window.__pwned = true</script>',
  '"><svg onload=alert(1)>',
  'javascript:alert(1)',
];

describe('untrusted text is shown as text', () => {
  it.each(XSS)('a test name or error holding %s never becomes markup', (payload) => {
    const { container } = render(
      <ul>
        <TestResultRow name={payload} tone="bad" statusLabel="Failed" note={payload} />
      </ul>,
    );
    expect(container.querySelector('img, script, svg[onload]')).toBeNull();
    expect(container.textContent).toContain(payload);
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it('keeps payloads inert in tables and timelines too', () => {
    const { container } = render(
      <>
        <DataTable
          caption="Runs"
          rows={[{ id: '1', name: XSS[0]! }]}
          rowKey={(r) => r.id}
          columns={[{ key: 'n', header: 'Name', primary: true, cell: (r) => r.name }]}
        />
        <TestTimeline label="Activity" items={[{ id: 'a', title: XSS[1]!, when: 'now' }]} />
      </>,
    );
    expect(container.querySelector('img, script')).toBeNull();
  });
});

describe('safeUrl', () => {
  it('keeps web addresses and local paths', () => {
    expect(safeUrl('https://example.com/logo.png')).toBe('https://example.com/logo.png');
    expect(safeUrl('http://example.com')).toBe('http://example.com/');
    expect(safeUrl('/settings')).toBe('/settings');
  });
  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:x',
    'file:///etc/passwd',
    '//evil.example/x',
    '/\\evil.example',
    'not a url',
    '',
  ])('refuses %j', (v) => expect(safeUrl(v)).toBeUndefined());
  it('refuses nothing and null', () => {
    expect(safeUrl(null)).toBeUndefined();
    expect(safeUrl(undefined)).toBeUndefined();
  });
});

describe('status is never colour alone', () => {
  it('shows words with an icon', () => {
    const { container } = render(<StatusBadge tone="bad">Failed</StatusBadge>);
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});

describe('DataTable', () => {
  const rows = [{ id: '1', name: 'Login', state: 'Passed' }];
  const columns = [
    { key: 'n', header: 'Name', primary: true, cell: (r: (typeof rows)[number]) => r.name },
    { key: 's', header: 'State', cell: (r: (typeof rows)[number]) => r.state },
  ];
  it('renders a table for tablets and cards for phones, with labels', () => {
    render(<DataTable caption="Tests" rows={rows} rowKey={(r) => r.id} columns={columns} />);
    expect(screen.getByRole('table', { hidden: true })).toBeTruthy();
    expect(screen.getAllByText('Login')).toHaveLength(2); // once per layout; CSS shows one
    expect(screen.getAllByText('State').length).toBeGreaterThanOrEqual(2);
  });
  it('shows the empty state instead when there is nothing', () => {
    render(
      <DataTable
        caption="Tests"
        rows={[]}
        rowKey={(r: { id: string }) => r.id}
        columns={[{ key: 'n', header: 'Name', cell: () => null }]}
        empty={<EmptyState title="No tests yet" />}
      />,
    );
    expect(screen.getByText('No tests yet')).toBeTruthy();
  });
});

describe('ConfirmationDialog', () => {
  it('asks first, and cancel backs out without confirming', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmationDialog
        open
        title="Delete this project?"
        confirmLabel="Delete"
        danger
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        This cannot be undone.
      </ConfirmationDialog>,
    );
    expect(screen.getByText('Delete this project?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', hidden: true }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete', hidden: true }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe('ToastProvider', () => {
  function Fire() {
    const toast = useToast();
    return (
      <button onClick={() => toast.error('Could not save. Check your connection.')}>go</button>
    );
  }
  it('announces messages in a polite live region and can be closed', () => {
    render(
      <ToastProvider>
        <Fire />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('go'));
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toContain('Could not save');
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Close' })));
    expect(region.textContent).not.toContain('Could not save');
  });
});

describe('chart text alternative', () => {
  it('gives the chart a label and a legend in words', () => {
    render(
      <StackedBars
        data={[{ label: 'Mon', passed: 3, failed: 1, other: 0 }]}
        names={{ passed: 'Passed', failed: 'Failed', other: 'Other', caption: 'Runs per day' }}
      />,
    );
    expect(screen.getByRole('img', { name: 'Runs per day' })).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();
  });
});

describe('navigation', () => {
  const all = NAV_GROUPS.flatMap((g) => g.items);
  it('sends project areas straight into the known project, else to the picker', () => {
    const runs = all.find((i) => i.label === 'nav.runs')!;
    expect(navHref(runs, 'p1')).toBe('/projects/p1/runs');
    expect(navHref(runs, null)).toBe('/p/runs');
  });
  it('lights up exactly one item for a page', () => {
    for (const [path, label] of [
      ['/', 'nav.dashboard'],
      ['/projects', 'nav.dashboard'],
      ['/projects/abc', 'nav.tests'],
      ['/projects/abc/tests/t1', 'nav.tests'],
      ['/projects/abc/suites', 'nav.tests'],
      ['/projects/abc/step-groups', 'nav.tests'],
      ['/projects/abc/pages', 'nav.tests'],
      ['/projects/abc/data-tables', 'nav.tests'],
      ['/projects/abc/import', 'nav.tests'],
      ['/projects/abc/runs/xyz', 'nav.runs'],
      ['/projects/abc/schedules', 'nav.runs'],
      ['/projects/abc/reports', 'nav.runs'],
      ['/projects/abc/reports/r1', 'nav.runs'],
      ['/settings/members', 'nav.settings'],
      ['/settings/audit', 'nav.settings'],
      ['/settings', 'nav.settings'],
    ] as const) {
      const hits = all.filter((i) => i.match(path)).map((i) => i.label);
      expect(hits, path).toEqual([label]);
    }
  });
});

describe('timeAgo', () => {
  it('uses plain relative words', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(timeAgo('2026-01-01T11:55:00Z', now)).toMatch(/5 minutes ago/);
    expect(timeAgo('2025-12-30T12:00:00Z', now)).toMatch(/2 days ago/);
  });
});

describe('folder tabs, linked cards and run labels', () => {
  it('marks the open tab and keeps jump links as plain anchors', () => {
    render(
      <FolderTabs
        label="Project"
        tabs={[
          { href: '/p/1/suites', label: 'Suites', color: '#288a7a', active: true },
          { href: '#sec-profile', label: 'Profile', color: '#c2548f' },
        ]}
      />,
    );
    expect(screen.getByRole('link', { name: 'Suites' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Profile' }).getAttribute('href')).toBe('#sec-profile');
    expect(screen.getByRole('navigation', { name: 'Project' })).toBeTruthy();
  });
  it('makes a metric card a link only when given an address', () => {
    render(
      <>
        <MetricCard label="Projects" value={2} icon={null} href="/projects" />
        <MetricCard label="Tests" value={5} icon={null} />
      </>,
    );
    expect(screen.getByRole('link', { name: /Projects/ }).getAttribute('href')).toBe('/projects');
    expect(screen.queryByRole('link', { name: /Tests/ })).toBeNull();
  });
  it('always labels a run as UI, API or both', () => {
    render(
      <>
        <RunKindBadge kind="UI" />
        <RunKindBadge kind="API" />
        <RunKindBadge kind="UI_API" />
      </>,
    );
    expect(screen.getAllByText(/UI|API/).length).toBeGreaterThanOrEqual(3);
  });
});
