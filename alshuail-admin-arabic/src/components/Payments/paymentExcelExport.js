import XlsxPopulate from 'xlsx-populate/browser/xlsx-populate-no-encryption';
import { statusInfo, typeLabel } from './paymentViewModel';

export async function buildPaymentWorkbook(payments, { filters, dates, search }, sourceLabel) {
  const workbook = await XlsxPopulate.fromBlankAsync();
  const sheet = workbook.sheet(0).name('المدفوعات');
  const rows = [
    ['رقم المدفوعة', 'الدافع', 'الهاتف', 'المستفيد', 'المبلغ', 'العملة', 'النوع', 'الحالة', 'المصدر', 'تاريخ الوصول', 'رقم عملية ميسر'],
    ...payments.map(p => [p.displayId, p.payerName, String(p.payerPhone || ''), p.is_on_behalf ? p.beneficiary?.full_name || 'غير محدد' : p.payerName, p.amount, p.currency, typeLabel(p.type), statusInfo(p.status)[1], sourceLabel(p.source), p.receivedDate, p.gateway_payment_id || ''])
  ];
  sheet.cell('A1').value(rows);
  sheet.rightToLeft(true);
  sheet.freezePanes('A2');
  sheet.range(1, 1, rows.length, 11).autoFilter().style({ fontFamily: 'Arial', fontSize: 11, verticalAlignment: 'center' });
  sheet.range('A1:K1').style({ bold: true, fill: '17624E', fontColor: 'FFFFFF' });
  sheet.row(1).height(30);
  [27, 32, 20, 32, 16, 12, 20, 24, 20, 18, 40].forEach((width, i) => sheet.column(i + 1).width(width));
  if (payments.length) sheet.range(2, 5, rows.length, 5).style('numberFormat', '#,##0.00');
  const summary = workbook.addSheet('ملخص التقرير');
  summary.rightToLeft(true);
  summary.cell('A1').value([
    ['تقرير المدفوعات المفلترة', 'القيمة'],
    ['عدد المعاملات', payments.length],
    ['نوع الدفعة', filters.type ? typeLabel(filters.type) : 'كل الأنواع'],
    ['حالة الدفع', filters.status ? statusInfo(filters.status)[1] : 'جميع الحالات'],
    ['مصدر الدفع', filters.source === 'other' ? 'خارج ميسر' : filters.source ? sourceLabel(filters.source) : 'جميع المصادر'],
    ['الدفع بالنيابة', filters.onBehalf === 'true' ? 'بالنيابة عن عضو' : filters.onBehalf === 'false' ? 'لنفس العضو' : 'كل الدفعات'],
    ['من تاريخ (بتوقيت الكويت)', dates.start || 'غير محدد'],
    ['إلى تاريخ (شامل)', dates.end || 'غير محدد'],
    ['البحث', search || 'بدون بحث'],
    ['وقت إنشاء التقرير (UTC)', new Date().toISOString()],
    ['نطاق التقرير', 'جميع النتائج المطابقة للفلاتر، عبر كل الصفحات']
  ]);
  summary.column('A').width(32);
  summary.column('B').width(65);
  summary.range('A1:B1').style({ bold: true, fill: '17624E', fontColor: 'FFFFFF' });
  return workbook;
}

export async function downloadPaymentExcel(payments, context, sourceLabel) {
  const workbook = await buildPaymentWorkbook(payments, context, sourceLabel);
  const blob = await workbook.outputAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `payments-${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
