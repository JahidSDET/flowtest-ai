import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { StepEditor } from '../src/components/step-editor';
import { highlight } from '../src/components/code-view';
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

describe('StepEditor: insert, duplicate and groups', () => {
  const two: Step[] = [
    { id: 'a', type: 'navigate', url: '/one' },
    { id: 'b', type: 'navigate', url: '/two' },
  ];
  it('inserts a step below the chosen one and duplicates a step', () => {
    render(<Harness initial={two} />);
    fireEvent.change(screen.getByLabelText('Add a step'), { target: { value: 'pressKey' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Insert below' })[0]!);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[1]).toContain('Press Enter');
    expect(items[2]).toContain('/two');
    fireEvent.click(screen.getAllByRole('button', { name: 'Duplicate' })[0]!);
    expect(screen.getByTestId('count').textContent).toBe('4');
  });

  it('names the step group in the sentence and only offers groups when some exist', () => {
    const steps: Step[] = [{ id: 'g', type: 'useStepGroup', stepGroupId: 'grp' }];
    const { unmount } = render(
      <StepEditor
        steps={steps}
        onChange={() => {}}
        stepGroups={[{ id: 'grp', name: 'Sign in' }]}
      />,
    );
    expect(screen.getByText('Run the step group "Sign in"')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Run a step group' })).toBeTruthy();
    unmount();
    render(<Harness />);
    expect(screen.queryByRole('option', { name: 'Run a step group' })).toBeNull();
  });
});

describe('highlight', () => {
  it('marks comments, strings and keywords without producing HTML', () => {
    const nodes = highlight("await page.goto('x'); // go");
    const text = nodes
      .map((n) =>
        typeof n === 'string' ? n : (n as { props: { children: string } }).props.children,
      )
      .join('');
    expect(text).toBe("await page.goto('x'); // go");
    expect(nodes.filter((n) => typeof n !== 'string')).toHaveLength(3);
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
