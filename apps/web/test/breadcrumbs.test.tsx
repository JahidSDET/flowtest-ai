import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Breadcrumbs } from '../src/components/breadcrumbs';

describe('Breadcrumbs', () => {
  it('marks the last item as the current page', () => {
    render(<Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Tests' }]} />);
    expect(screen.getByText('Tests').getAttribute('aria-current')).toBe('page');
  });
});
