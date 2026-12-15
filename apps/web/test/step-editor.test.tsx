import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { StepEditor } from '../src/components/step-editor';
import { suiteOptions } from '../src/lib/library';

afterEach(cleanup);

function Harness({ initial = [], readOnly = false }: { initial?: Step[]; readOnly?: boolean }) {
  const [steps, setSteps] = useState<Step[]>(initial);
  return (
    <>
      <StepEditor steps={steps} onChange={setSteps} readOnly={readOnly} />
      <output data-testid="count">{steps.length}</output>
    </>
  );
}

describe('StepEditor', () => {
  it('shows an empty state, adds a step in plain language and removes it', () => {
    render(<Harness />);
    expect(screen.getByText(/no steps yet/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Add a step'), { target: { value: 'navigate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
    expect(screen.getByText('Go to {{baseUrl}}/')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByTestId('count').textContent).toBe('0');
  });

  it('reorders steps with the arrow buttons', () => {
    const steps: Step[] = [
      { id: 'a', type: 'navigate', url: '/one' },
      { id: 'b', type: 'navigate', url: '/two' },
    ];
    render(<Harness initial={steps} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Move step down' })[0]!);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toContain('/two');
    expect(items[1]).toContain('/one');
  });

  it('offers no editing controls to viewers', () => {
    render(<Harness initial={[{ id: 'a', type: 'navigate', url: '/one' }]} readOnly />);
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add step' })).toBeNull();
  });
});

describe('suiteOptions', () => {
  it('indents child suites under their parents', () => {
    const base = { projectId: 'p', position: 0, testCount: 0 };
    const opts = suiteOptions([
      { ...base, id: 'b', parentId: 'a', name: 'Payments' },
      { ...base, id: 'a', parentId: null, name: 'Checkout' },
    ]);
    expect(opts.map((o) => o.label)).toEqual(['Checkout', '— Payments']);
  });
});
