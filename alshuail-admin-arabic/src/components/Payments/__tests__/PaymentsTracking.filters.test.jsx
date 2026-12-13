import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useAuth } from '../../../contexts/AuthContext';
import { apiService } from '../../../services/api';
import PaymentsTracking from '../PaymentsTracking';
import { filterPayments, normalizePayment, paymentTotals } from '../paymentViewModel';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../services/api', () => ({ apiService: { request: jest.fn() } }));
jest.mock('../PendingRefundReview', () => () => <div />);
jest.mock('../GatewayFinancialExceptionsReview', () => () => <div />);
jest.mock('../GatewayReconciliationReviewQueue', () => () => <div />);
jest.mock('../PaymentDateFilter', () => ({ onApply }) => <button onClick={() => onApply({ start: '2026-09-08', end: '2026-09-08' })}>تاريخ تجريبي 8 سبتمبر</button>);
const make = (id, category, status, overrides = {}) => ({ id, payment_number: `PAY-${id}`, category, status, amount: '100.00', currency: 'SAR', created_at: '2026-09-08T09:00:00Z', gateway_provider: 'moyasar', payer: { full_name: `عضو ${id}`, phone: '96512345678' }, ...overrides });
const fixtures = [make('sub', 'subscription', 'paid'), make('initiative', 'initiative', 'paid'), make('diya', 'diya', 'refunded'), make('old', 'initiative', 'paid', { created_at: '2026-09-07T10:00:00Z' }), make('cancel', 'initiative', 'cancelled')];
beforeEach(() => {
  jest.clearAllMocks();
  useAuth.mockReturnValue({ user: { role: 'super_admin' }, canAccessModule: () => true });
  apiService.request.mockResolvedValue({ success: true, data: fixtures });
});
const table = () => screen.getByRole('table');
test('combines category, status, source and inclusive arrival date; clearing restores rows', async () => {
  render(<PaymentsTracking />);
  await screen.findByText('عضو sub');
  fireEvent.click(within(screen.getByRole('group', { name: 'نوع الدفعة' })).getByRole('button', { name: 'مبادرات' }));
  fireEvent.change(screen.getByLabelText('حالة الدفع'), { target: { value: 'paid' } });
  fireEvent.change(screen.getByLabelText('مصدر الدفع'), { target: { value: 'moyasar' } });
  fireEvent.click(screen.getByText('تاريخ تجريبي 8 سبتمبر'));
  expect(within(table()).getByText('عضو initiative')).toBeInTheDocument();
  expect(within(table()).queryByText('عضو sub')).not.toBeInTheDocument();
  expect(within(table()).queryByText('عضو old')).not.toBeInTheDocument();
  expect(within(table()).queryByText('عضو cancel')).not.toBeInTheDocument();
  expect(within(table()).getAllByRole('row')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'مسح الفلاتر' }));
  expect(within(table()).getAllByRole('row')).toHaveLength(6);
  expect(apiService.request).toHaveBeenCalledTimes(1);
});
test('keeps search input focused while typing and searches actual payment numbers', async () => {
  render(<PaymentsTracking />);
  await screen.findByText('عضو sub');
  const input = screen.getByRole('searchbox');
  input.focus();
  for (const value of ['P', 'PA', 'PAY-sub']) {
    fireEvent.change(input, { target: { value } });
    expect(input).toHaveFocus();
  }
  expect(within(table()).getAllByRole('row')).toHaveLength(2);
  expect(within(table()).getByText('PAY-sub')).toBeInTheDocument();
});
test('does not treat refund and cancelled statuses as unknown', async () => {
  render(<PaymentsTracking />);
  await screen.findByText('عضو diya');
  expect(within(table()).getByText('مسترد')).toBeInTheDocument();
  expect(within(table()).getByText('ملغي')).toBeInTheDocument();
});
test('loads additional API batches, even when pagination.total is only the batch size', async () => {
  apiService.request.mockResolvedValueOnce({ data: Array.from({ length: 250 }, (_, i) => make(`row${i}`, 'subscription', 'paid')), pagination: { total: 250 } }).mockResolvedValueOnce({ data: [make('last', 'diya', 'paid')], pagination: { total: 1 } });
  render(<PaymentsTracking />);
  await waitFor(() => expect(apiService.request).toHaveBeenCalledTimes(2));
  expect(apiService.request.mock.calls[1][0]).toContain('offset=250');
  await screen.findByText('من 251 معاملة في السجل');
  fireEvent.click(within(screen.getByRole('group', { name: 'نوع الدفعة' })).getByRole('button', { name: 'ديات' }));
  expect(await within(table()).findByText('عضو last')).toBeInTheDocument();
});
test('shows an error rather than fabricated or incomplete payment totals', async () => {
  apiService.request.mockRejectedValue(new Error('offline'));
  render(<PaymentsTracking />);
  expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
test('normalizes Kuwait midnight and does not default absent payment facts to paid subscriptions', () => {
  const payment = normalizePayment({ id: 'unknown', created_at: '2026-09-07T22:00:00Z' });
  expect(payment.receivedDate).toBe('2026-09-08');
  expect(payment.status).toBe('unknown');
  expect(payment.type).toBe('other');
  expect(filterPayments([payment], {}, { start: '2026-09-08', end: '2026-09-08' }, '')).toHaveLength(1);
});
test('keeps distinct currencies separate and preserves subscription plan categories', () => {
  const subscription = normalizePayment(make('sub', 'subscription', 'paid', { financing_plan_id: 'plan' }));
  const financing = normalizePayment(make('loan', null, 'paid', { financing_plan_id: 'plan', currency: 'KWD' }));
  expect(subscription.type).toBe('subscription');
  expect(financing.type).toBe('financing');
  expect(paymentTotals([subscription, financing])).toBe('100 ريال · 100 KWD');
});
