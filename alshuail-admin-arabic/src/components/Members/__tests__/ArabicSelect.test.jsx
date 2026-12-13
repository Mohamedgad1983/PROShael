import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ArabicSelect from '../ArabicSelect';

test('labels the native select and preserves the existing change-event contract', () => {
  const change = jest.fn();
  render(<ArabicSelect label="الفخذ" value="a" name="branch" onChange={change} options={[{ value: 'a', label: 'الأول' }, { value: 'b', label: 'الثاني' }]} />);
  const field = screen.getByRole('combobox', { name: 'الفخذ' });
  expect(field).toHaveValue('a');
  fireEvent.change(field, { target: { value: 'b' } });
  expect(change.mock.calls[0][0].target.name).toBe('branch');
});

test('does not silently replace legacy values absent from available options', () => {
  render(<ArabicSelect label="الفخذ" value="قيمة سابقة" onChange={() => {}} options={[]} />);
  expect(screen.getByRole('combobox', { name: 'الفخذ' })).toHaveValue('قيمة سابقة');
  expect(screen.getByRole('option', { name: 'قيمة سابقة' })).toBeInTheDocument();
});
