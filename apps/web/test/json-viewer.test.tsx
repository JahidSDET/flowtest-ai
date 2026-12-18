import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JsonViewer } from '../src/components/json-viewer';
import { ResponsePanel } from '../src/components/response-panel';
import { inferSchema } from '../src/lib/infer-schema';

afterEach(cleanup);

const body = JSON.stringify({
  id: 7,
  name: 'Rex',
  tags: ['a', 'b'],
  owner: { 'full name': 'Sam', n: null },
});

describe('JsonViewer', () => {
  it('shows values and folds objects', () => {
    render(<JsonViewer text={body} />);
    expect(screen.getByText('"Rex"')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { expanded: true }).at(-1)!);
    expect(screen.getAllByRole('button', { expanded: false }).length).toBeGreaterThan(0);
  });
  it('adds a check for a clicked value, with a path that works for odd keys', () => {
    const onCheck = vi.fn();
    render(<JsonViewer text={body} onCheck={onCheck} />);
    fireEvent.click(screen.getAllByText('Check it exists')[0]!);
    expect(onCheck).toHaveBeenLastCalledWith({ path: '$.id', value: 7, kind: 'exists' });
    fireEvent.click(screen.getByText('Expand all'));
    fireEvent.click(screen.getAllByText(/Check it equals "Sam"/)[0]!);
    expect(onCheck).toHaveBeenLastCalledWith({
      path: "$.owner['full name']",
      value: 'Sam',
      kind: 'equals',
    });
    fireEvent.click(screen.getAllByText(/Check it equals "b"/)[0]!);
    expect(onCheck).toHaveBeenLastCalledWith({ path: '$.tags[1]', value: 'b', kind: 'equals' });
  });
  it('shows text that is not JSON as it is', () => {
    render(<JsonViewer text="plain words" />);
    expect(screen.getByText('plain words')).toBeTruthy();
    expect(screen.getByText(/not JSON/)).toBeTruthy();
  });
});

describe('ResponsePanel', () => {
  it('shows status, time, size and headers', () => {
    render(
      <ResponsePanel
        record={{
          durationMs: 42.4,
          response: {
            status: 201,
            statusText: 'Created',
            headers: { 'content-type': 'application/json' },
            body,
            truncated: false,
          },
        }}
      />,
    );
    expect(screen.getByText('201 Created')).toBeTruthy();
    expect(screen.getByText(/42 ms/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Headers (1)' }));
    expect(screen.getByText('content-type')).toBeTruthy();
  });
  it('says what to do when nothing was sent yet', () => {
    render(<ResponsePanel record={null} />);
    expect(screen.getByText(/Send the request/)).toBeTruthy();
  });
});

describe('inferSchema', () => {
  it('describes types and required keys', () => {
    expect(inferSchema({ id: 1, price: 1.5, ok: true, tags: ['a'], none: null })).toEqual({
      type: 'object',
      required: ['id', 'price', 'ok', 'tags', 'none'],
      properties: {
        id: { type: 'integer' },
        price: { type: 'number' },
        ok: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } },
        none: { type: 'null' },
      },
    });
  });
});
