import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import React from 'react';

import InitiativeRequests from '../InitiativeRequests';

jest.mock('axios');
jest.mock('../../../components/Reports/FinancialReport', () => ({
  ReportPDFButton: () => <button type="button">PDF</button>,
  reportMoney: (value: unknown) => `${Number(value || 0)} ر.س`,
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;

const row = {
  id: 'req-1', serial_number: '2026-0003', title_ar: 'عانية زواج', beneficiary_name_ar: 'مستفيد',
  status: 'active', target_amount: null, current_amount: 750.5, created_at: '2026-12-13T10:00:00Z',
  request_stage: 'executive', awaiting_me: true,
};

const detail = (allowed: string[]) => ({
  data: {
    request: row,
    allowed_actions: allowed,
    events: [
      { id: 'e1', action: 'assigned_to_committee', from_stage: null, to_stage: 'committee', actor_name: 'الأدمن', actor_role: 'super_admin', reason: null, created_at: '2026-12-13T10:00:00Z', attachment: null },
      { id: 'e2', action: 'finance_rejected', from_stage: 'finance', to_stage: 'executive', actor_name: 'المالي', actor_role: 'financial_manager', reason: 'الخطاب غير موقّع', created_at: '2026-12-20T10:00:00Z', attachment: null },
    ],
    contributors: [{ id: 'c1', amount: 500, contributed_at: '2026-12-14', full_name: 'عضو أول', membership_number: '10001' }],
    contributors_total: 500,
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.setItem('token', 'test-token');
  (mockedAxios.isAxiosError as unknown as jest.Mock).mockReturnValue(false);
  mockedAxios.get.mockImplementation(async (url) => (
    String(url).endsWith('/initiative-requests')
      ? { data: { requests: [row], inbox_count: 1 } }
      : detail(['executive_approve', 'executive_reject'])
  ));
});

const openRequest = async () => {
  render(<InitiativeRequests />);
  fireEvent.click(await screen.findByText('عانية زواج'));
  await screen.findByText('سجل حركة الطلب');
};

test('lists requests with serial number and stage, and searches by serial', async () => {
  render(<InitiativeRequests />);
  expect(await screen.findByText('2026-0003')).toBeInTheDocument();
  expect(screen.getByText('لدى المدير التنفيذي')).toBeInTheDocument();
  expect(screen.getByText('بانتظار إجرائي (1)')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('بحث بالرقم التسلسلي أو اسم المبادرة'), { target: { value: '2026-0003' } });
  await waitFor(() => expect(mockedAxios.get).toHaveBeenLastCalledWith(
    expect.stringContaining('/initiative-requests'),
    expect.objectContaining({ params: expect.objectContaining({ q: '2026-0003', scope: 'inbox' }) })
  ));
});

test('shows the movement log with reasons and the contributors total', async () => {
  await openRequest();
  expect(screen.getByText(/رفض القيادي المالي/)).toBeInTheDocument();
  expect(screen.getByText('السبب: الخطاب غير موقّع')).toBeInTheDocument();
  expect(screen.getByText('عضو أول')).toBeInTheDocument();
  expect(screen.getByText('إجمالي المبالغ')).toBeInTheDocument();
});

test('approval is blocked until the disbursement letter is attached', async () => {
  await openRequest();
  fireEvent.click(screen.getByRole('button', { name: 'موافقة' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('إرفاق المستند إلزامي');
  expect(mockedAxios.post).not.toHaveBeenCalled();
});

test('rejection requires a reason and then posts it', async () => {
  mockedAxios.post.mockResolvedValue({ data: { message: 'تم تنفيذ الإجراء' } });
  await openRequest();
  fireEvent.click(screen.getByRole('button', { name: 'رفض' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('اكتب السبب');

  fireEvent.change(screen.getByLabelText(/سبب الرفض/), { target: { value: 'المبلغ لا يطابق الكشف' } });
  fireEvent.click(screen.getByRole('button', { name: 'رفض' }));
  await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
  const form = mockedAxios.post.mock.calls[0][1] as FormData;
  expect(form.get('action')).toBe('executive_reject');
  expect(form.get('reason')).toBe('المبلغ لا يطابق الكشف');
});

test('a viewer with no pending action sees no action panel', async () => {
  mockedAxios.get.mockImplementation(async (url) => (
    String(url).endsWith('/initiative-requests') ? { data: { requests: [row], inbox_count: 0 } } : detail([])
  ));
  await openRequest();
  expect(screen.queryByText('الإجراء المطلوب منك')).not.toBeInTheDocument();
});
