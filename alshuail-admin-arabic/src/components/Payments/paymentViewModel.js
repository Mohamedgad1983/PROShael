export const PAYMENT_TYPES = [
  ['subscription', 'اشتراكات'], ['diya', 'ديات'], ['initiative', 'مبادرات'],
  ['financing', 'أقساط تمويل'], ['contribution', 'مساهمات'], ['occasion', 'مناسبات'], ['other', 'أخرى']
];
export const PAYMENT_STATUSES = [
  ['paid', 'مكتمل', 'success'], ['pending', 'معلق', 'warning'],
  ['pending_verification', 'بانتظار التحقق', 'warning'], ['approved', 'معتمد', 'info'],
  ['pending_refund', 'بانتظار الاسترداد', 'warning'], ['refunded', 'مسترد', 'info'],
  ['cancelled', 'ملغي', 'neutral'], ['failed', 'فشل', 'danger'], ['rejected', 'مرفوض', 'danger'],
  ['unknown', 'غير محدد', 'neutral']
];
export const statusInfo = status => PAYMENT_STATUSES.find(([key]) => key === status) || [status, status || 'غير محدد', 'neutral'];
export const typeLabel = type => PAYMENT_TYPES.find(([key]) => key === type)?.[1] || 'أخرى';
const kuwaitDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuwait', year: 'numeric', month: '2-digit', day: '2-digit' });
export function receivedDate(payment) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(payment.received_date || '')) return payment.received_date;
  if (!payment.created_at) return '';
  const date = new Date(payment.created_at);
  if (Number.isNaN(date.getTime())) return '';
  const parts = kuwaitDate.formatToParts(date);
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-');
}
export function normalizePayment(payment) {
  const rawType = payment.category || payment.payment_type;
  const type = payment.financing_plan_id && rawType !== 'subscription' && rawType !== 'initiative'
    ? 'financing' : (PAYMENT_TYPES.some(([key]) => key === rawType) ? rawType : 'other');
  return {
    ...payment,
    amount: Number(payment.amount) || 0,
    currency: payment.currency || 'SAR',
    displayId: payment.payment_number || payment.payment_id || `PAY-${String(payment.id).slice(0, 8)}`,
    type,
    status: payment.status === 'completed' ? 'paid' : (payment.status || 'unknown'),
    source: payment.gateway_provider || payment.payment_method || 'unknown',
    receivedDate: receivedDate(payment),
    payerName: payment.payer?.full_name || payment.payer_name || 'غير محدد',
    payerPhone: payment.payer?.phone || payment.payer_phone || '',
  };
}
const normalizeSearch = value => String(value || '').toLowerCase().replace(/[٠-٩]/g, digit => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit)).trim();
export function filterPayments(payments, filters, dates, search) {
  const needle = normalizeSearch(search);
  return payments.filter(p => {
    const searchable = [p.displayId, p.id, p.gateway_payment_id, p.payerName, p.payerPhone, p.beneficiary?.full_name, p.beneficiary?.phone].map(normalizeSearch);
    return (!needle || searchable.some(value => value.includes(needle)))
      && (!filters.type || p.type === filters.type)
      && (!filters.status || p.status === filters.status)
      && (!filters.source || (filters.source === 'other' ? p.source !== 'moyasar' : p.source === filters.source))
      && (!filters.onBehalf || Boolean(p.is_on_behalf) === (filters.onBehalf === 'true'))
      && (!dates.start || (p.receivedDate && p.receivedDate >= dates.start))
      && (!dates.end || (p.receivedDate && p.receivedDate <= dates.end));
  });
}
export function paymentTotals(payments) {
  return Object.entries(payments.reduce((totals, p) => {
    totals[p.currency] = (totals[p.currency] || 0) + p.amount;
    return totals;
  }, {})).map(([currency, amount]) => `${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency === 'SAR' ? 'ريال' : currency}`).join(' · ') || '0 ريال';
}
