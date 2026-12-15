import * as React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MultiSelectCombobox } from './index';

const OPTIONS = [
  { value: 'grades.export', label: 'grades.export' },
  { value: 'outcomes.view', label: 'outcomes.view' },
  { value: 'grades.release', label: 'grades.release' },
];

describe('MultiSelectCombobox', () => {
  it('supports uncontrolled multi-select, search filtering, keyboard navigation, and clear', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <MultiSelectCombobox
        id="caps"
        label="Capabilities"
        options={OPTIONS}
        defaultValue={['outcomes.view']}
        onChange={onChange}
      />,
    );

    const trigger = screen.getByRole('combobox', { name: 'Capabilities' });
    expect(trigger).toHaveTextContent('outcomes.view');

    await user.click(trigger);
    const search = screen.getByRole('searchbox', {
      name: 'Capabilities search',
    });
    expect(search).toHaveFocus();

    await user.type(search, 'grades');
    expect(
      screen.queryByRole('option', { name: 'outcomes.view' }),
    ).not.toBeInTheDocument();

    const exportOpt = screen.getByRole('option', { name: 'grades.export' });
    const releaseOpt = screen.getByRole('option', { name: 'grades.release' });
    exportOpt.focus();
    await user.keyboard('{ArrowDown}');
    expect(releaseOpt).toHaveFocus();

    await user.click(exportOpt);
    expect(onChange).toHaveBeenLastCalledWith([
      'outcomes.view',
      'grades.export',
    ]);

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenLastCalledWith([]);

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
