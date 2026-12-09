import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MultiPick, type PickOption } from './MultiPick';

const OPTIONS: PickOption[] = [
  { value: 'h1', label: 'WKS-01', hint: '10.0.0.1', section: 'Hosts' },
  { value: 'h2', label: 'DC-01', hint: '10.0.0.5', section: 'Hosts' },
  {
    value: 'net:10.0.0.0/24',
    label: '10.0.0.0/24',
    chip: 'Subnet: 10.0.0.0/24',
    section: 'Subnets',
  },
];

function Harness({ initial = [] as string[] }) {
  const [sel, setSel] = useState(initial);
  return (
    <>
      <MultiPick
        id="f"
        label="Hosts"
        placeholder="All hosts"
        options={OPTIONS}
        selected={sel}
        onChange={setSel}
        chipLabel={() => '(deleted host)'}
      />
      <output data-testid="sel">{sel.join('|')}</output>
    </>
  );
}

describe('MultiPick', () => {
  it('searches by label or hint, picks with the keyboard and mouse, and removes chips', () => {
    render(<Harness />);
    const box = screen.getByRole('combobox', { name: 'Hosts' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '10.0.0.5' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['DC-0110.0.0.5']);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByTestId('sel').textContent).toBe('h2');

    // picked values leave the list
    fireEvent.change(box, { target: { value: '' } });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.mouseDown(screen.getByRole('option', { name: /10\.0\.0\.0\/24/ }));
    expect(screen.getByTestId('sel').textContent).toBe('h2|net:10.0.0.0/24');
    expect(screen.getByText('Subnet: 10.0.0.0/24')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove DC-01' }));
    expect(screen.getByTestId('sel').textContent).toBe('net:10.0.0.0/24');
    fireEvent.keyDown(box, { key: 'Backspace' });
    expect(screen.getByTestId('sel').textContent).toBe('');
  });

  it('labels a pick that is no longer an option', () => {
    render(<Harness initial={['gone']} />);
    expect(screen.getByRole('button', { name: 'Remove (deleted host)' })).toBeTruthy();
  });
});
