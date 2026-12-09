import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import HijriDateInput from '../HijriDateInput';

test('labels calendar parts and preserves Gregorian storage when editing either calendar', () => {
  const change = jest.fn();
  render(<HijriDateInput label="تاريخ الميلاد" value="2026-09-19" onChange={change} />);
  expect(screen.getByRole('group', { name: 'تاريخ الميلاد' })).toBeInTheDocument();
  expect(screen.getByLabelText('التاريخ الميلادي')).toHaveValue('2026-09-19');
  fireEvent.change(screen.getByLabelText('التاريخ الميلادي'), { target: { value: '2026-09-20' } });
  expect(change).toHaveBeenLastCalledWith('2026-09-20');
  fireEvent.change(screen.getByLabelText('اليوم'), { target: { value: '10' } });
  expect(change.mock.calls.at(-1)[0]).toMatch(/^2026-09-\d{2}$/);
});

test('clearing Gregorian date clears its linked Hijri fields', () => {
  const change = jest.fn();
  render(<HijriDateInput value="2026-09-19" onChange={change} />);
  fireEvent.change(screen.getByLabelText('التاريخ الميلادي'), { target: { value: '' } });
  expect(change).toHaveBeenLastCalledWith('');
  expect(screen.getByLabelText('الشهر')).toHaveValue('');
  expect(screen.getByLabelText('السنة')).toHaveValue(null);
});

test('renders an API timestamp in the native date field without shifting its calendar date', () => {
  render(<HijriDateInput value="2026-09-19T00:00:00.000Z" onChange={jest.fn()} />);
  expect(screen.getByLabelText('التاريخ الميلادي')).toHaveValue('2026-09-19');
});
