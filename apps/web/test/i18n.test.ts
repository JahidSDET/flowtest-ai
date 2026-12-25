import { describe, expect, it } from 'vitest';
import { t } from '../src/lib/i18n';

describe('i18n', () => {
  it('returns English text and falls back for unknown locales', () => {
    expect(t('app.name')).toBe('FlowTest Genius');
    expect(t('app.name', {}, 'de')).toBe('FlowTest Genius');
  });
});
