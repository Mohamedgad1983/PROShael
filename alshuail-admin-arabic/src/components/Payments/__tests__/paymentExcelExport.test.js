import XlsxPopulate from 'xlsx-populate/browser/xlsx-populate-no-encryption';
import { buildPaymentWorkbook } from '../paymentExcelExport';
import { filterPayments, normalizePayment } from '../paymentViewModel';

test('exports all filtered rows as a real workbook, with numeric amounts and literal text', async () => {
  const payments = Array.from({ length: 26 }, (_, i) => normalizePayment({ id: String(i), category: i === 25 ? 'diya' : 'subscription', status: 'paid', amount: 12.5, payer_name: '=SUM(1,2)', payer_phone: '001234', created_at: '2026-09-10T08:00:00Z' }));
  const context = { filters: { type: 'subscription' }, dates: { start: '2026-09-10', end: '2026-09-10' }, search: '' };
  const filtered = filterPayments(payments, context.filters, context.dates, context.search);
  const book = await buildPaymentWorkbook(filtered, context, () => 'ميسر');
  const bytes = await book.outputAsync({ type: 'uint8array' });
  const result = await XlsxPopulate.fromDataAsync(bytes);
  const sheet = result.sheet('المدفوعات');
  expect(sheet.usedRange().value()).toHaveLength(26);
  expect(sheet.cell('E2').value()).toBe(12.5);
  expect(sheet.cell('B2').value()).toBe('=SUM(1,2)');
  expect(sheet.cell('B2').formula()).toBeUndefined();
  expect(sheet.cell('C2').value()).toBe('001234');
  expect(String(sheet.rightToLeft())).toBe('true');
  expect(result.sheet('ملخص التقرير').cell('B2').value()).toBe(25);
});
