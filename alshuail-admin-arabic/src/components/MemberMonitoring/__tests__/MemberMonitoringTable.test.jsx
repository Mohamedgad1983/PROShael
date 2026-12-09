import React from 'react';
import { render, screen, within, fireEvent } from '@testing-library/react';
import MemberMonitoringTable from '../MemberMonitoringTable';

it('keeps nine cells per member and preserves sorting and member actions', () => {
  const member = { id: 'test', memberId: '10001', fullName: 'عضو تجريبي', phone: '500000000', tribalSection: 'اختبار', currentBalance: 3000, requiredPayment: 0, status: 'excellent', statusText: 'ممتاز' };
  const sort = jest.fn();
  const view = jest.fn();
  const contact = jest.fn();
  render(<MemberMonitoringTable members={[member]} onSort={sort} onViewMemberDetails={view} onContactMember={contact} />);
  const row = screen.getAllByRole('row')[1];
  expect(within(row).getAllByRole('cell')).toHaveLength(9);
  expect(within(row).getByText('ممتاز')).toBeVisible();
  fireEvent.click(screen.getByRole('columnheader', { name: 'رقم العضوية' }));
  expect(sort).toHaveBeenCalledWith('memberId');
  fireEvent.click(within(row).getByRole('button', { name: 'عرض' }));
  expect(view).toHaveBeenCalledWith(member);
  fireEvent.click(within(row).getByRole('button', { name: 'تواصل' }));
  expect(contact).toHaveBeenCalledWith(member);
});
