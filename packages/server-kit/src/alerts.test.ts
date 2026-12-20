import { describe, expect, it } from 'vitest';
import { decideAlert, headline, type AlertMemory, type AlertSettings } from './notify.js';

const settings: AlertSettings = { onlyFailures: true, onRecovered: true, remindAfterMinutes: null };
const t0 = new Date('2026-12-20T00:00:00Z');
const later = (min: number) => new Date(t0.getTime() + min * 60_000);

describe('decideAlert', () => {
  it('sends once per failure streak and once when it recovers', () => {
    const a = decideAlert('FAILED', null, settings, t0);
    expect(a.send).toBe('failed');
    const b = decideAlert('ERROR', a.next, settings, later(5));
    expect(b.send).toBeNull();
    expect(b.next?.failStreak).toBe(2);
    const c = decideAlert('PASSED', b.next, settings, later(10));
    expect(c).toMatchObject({ send: 'recovered', failedRuns: 2 });
    expect(c.next).toMatchObject({ failing: false, failStreak: 0 });
    expect(decideAlert('PASSED', c.next, settings, later(15)).send).toBeNull();
  });

  it('reminds only after the chosen time', () => {
    const s = { ...settings, remindAfterMinutes: 60 };
    const a = decideAlert('FAILED', null, s, t0);
    const b = decideAlert('FAILED', a.next, s, later(59));
    expect(b.send).toBeNull();
    const c = decideAlert('FAILED', b.next, s, later(61));
    expect(c.send).toBe('failed');
    expect(c.next?.lastNotifiedAt).toEqual(later(61));
  });

  it('stays quiet about recovery when it is switched off, but still resets', () => {
    const failing: AlertMemory = {
      failing: true,
      failStreak: 3,
      failingSince: t0,
      lastNotifiedAt: t0,
    };
    const r = decideAlert('PASSED', failing, { ...settings, onRecovered: false }, later(5));
    expect(r.send).toBeNull();
    expect(r.next?.failing).toBe(false);
  });

  it('sends passes only when asked, and ignores cancelled runs', () => {
    expect(decideAlert('PASSED', null, { ...settings, onlyFailures: false }, t0).send).toBe(
      'passed',
    );
    const failing: AlertMemory = {
      failing: true,
      failStreak: 1,
      failingSince: t0,
      lastNotifiedAt: t0,
    };
    const c = decideAlert('CANCELLED', failing, settings, later(1));
    expect(c.send).toBeNull();
    expect(c.next).toBeNull();
  });

  it('words the recovery message', () => {
    expect(
      headline({
        kind: 'suite_run',
        status: 'PASSED',
        name: 'Smoke',
        projectName: 'Shop',
        environmentName: null,
        url: 'x',
        durationSeconds: null,
        recovered: { failedRuns: 2 },
      }),
    ).toBe('✅ Suite "Smoke" is passing again in Shop');
  });
});
