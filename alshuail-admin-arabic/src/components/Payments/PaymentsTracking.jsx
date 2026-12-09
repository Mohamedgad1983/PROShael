import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownTrayIcon, ArrowPathIcon, ArrowUturnLeftIcon, ArrowsRightLeftIcon, BanknotesIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, EyeIcon, FunnelIcon, MagnifyingGlassIcon, ShieldExclamationIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { useAuth } from '../../contexts/AuthContext';
import { apiService } from '../../services/api';
import { logger } from '../../utils/logger';
import PaymentDateFilter from './PaymentDateFilter';
import PendingRefundReview from './PendingRefundReview';
import GatewayFinancialExceptionsReview from './GatewayFinancialExceptionsReview';
import GatewayReconciliationReviewQueue from './GatewayReconciliationReviewQueue';
import { PAYMENT_TYPES, PAYMENT_STATUSES, normalizePayment, filterPayments, paymentTotals, statusInfo, typeLabel } from './paymentViewModel';
import './PaymentsTracking.css';
import { downloadPaymentExcel } from './paymentExcelExport';

const EMPTY_FILTERS = { type: '', status: '', source: '', onBehalf: '' };
const PAGE_SIZE = 20;
const money = payment => `${payment.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${payment.currency === 'SAR' ? 'ريال' : payment.currency}`;
const sourceLabel = source => ({ moyasar: 'ميسر', cash: 'نقدي', bank_transfer: 'تحويل بنكي', app_payment: 'دفع التطبيق', credit_card: 'بطاقة', stc_pay: 'STC Pay' }[source] || 'غير محدد');
function StatusBadge({ status }) {
  const [, label, tone] = statusInfo(status);
  return <span className={`payments-status payments-status--${tone}`}><span aria-hidden="true" />{label}</span>;
}
function PaymentDetails({ payment, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return <dialog ref={dialog} className="payments-detail" onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }} aria-labelledby="payment-detail-title" dir="rtl">
    <div className="payments-detail__header"><div><p>تفاصيل المعاملة</p><h2 id="payment-detail-title"><bdi>{payment.displayId}</bdi></h2></div><button type="button" onClick={onClose} aria-label="إغلاق تفاصيل الدفعة"><XMarkIcon /></button></div>
    <div className="payments-detail__amount"><strong>{money(payment)}</strong><StatusBadge status={payment.status} /></div>
    <dl>{[
      ['الدافع', payment.payerName], ['رقم الهاتف', payment.payerPhone || '—'],
      ['المستفيد', payment.is_on_behalf ? payment.beneficiary?.full_name || 'غير محدد' : 'نفس الدافع'],
      ['نوع الدفعة', typeLabel(payment.type)], ['مصدر الدفع', sourceLabel(payment.source)],
      ['تاريخ وصول الدفعة', payment.receivedDate || '—'], ['رقم عملية ميسر', payment.gateway_payment_id || '—'],
      ['حالة بوابة الدفع', payment.gateway_status ? ({ not_submitted: 'لم تُرسل للدفع', prepared_v2: 'جاهزة للدفع', initiated: 'بدأت عملية الدفع', authorized: 'مصرّح بها', captured: 'تم التحصيل', voided: 'أُلغي التفويض' }[payment.gateway_status] || statusInfo(payment.gateway_status)[1]) : '—'],
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
    {payment.status === 'pending_refund' && <p className="payments-notice">طلب الاسترداد قيد المعالجة. هذه الحالة لا تعني أن المبلغ أُعيد من بوابة الدفع.</p>}
  </dialog>;
}
function PaymentsTracking() {
  const { user, canAccessModule } = useAuth();
  const allowed = canAccessModule('financial');
  const canReview = ['super_admin', 'financial_manager'].includes(user?.role);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [activeTab, setActiveTab] = useState('transactions');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [dates, setDates] = useState({ start: '', end: '' });
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('latest');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [counts, setCounts] = useState({ refunds: null, exceptions: null, reconciliation: null });
  const requestId = useRef(0);
  const loadPayments = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const all = [];
      const batchSize = 250;
      const refresh = Date.now();
      for (let offset = 0; ; offset += batchSize) {
        const response = await apiService.request(`/api/payments?limit=${batchSize}&offset=${offset}&sort_by=created_at&_refresh=${refresh}`);
        if (current !== requestId.current) return;
        const batch = Array.isArray(response) ? response : response?.data;
        if (response?.success === false || !Array.isArray(batch)) throw new Error('Invalid payments response');
        all.push(...batch);
        // API pagination.total is the current batch count, not the overall count.
        if (batch.length < batchSize) break;
        if (offset >= 100000) throw new Error('Payment list exceeds supported size');
      }
      setPayments([...new Map(all.map(p => [p.id, normalizePayment(p)])).values()]);
    } catch (err) {
      if (current !== requestId.current) return;
      logger.error('Error loading payments data', { error: err.message });
      setError('تعذر تحميل المدفوعات. أعد المحاولة للحصول على بيانات محدثة.');
      setPayments([]);
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (allowed) loadPayments();
    return () => { requestId.current += 1; };
  }, [allowed, loadPayments]);
  const filtered = useMemo(() => filterPayments(payments, filters, dates, search).sort((a, b) => {
    if (sort === 'amount') return b.amount - a.amount;
    const delta = (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
    return sort === 'oldest' ? -delta : delta;
  }), [payments, filters, dates, search, sort]);
  useEffect(() => { setPage(1); }, [filters, dates, search, sort]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const completed = filtered.filter(p => p.status === 'paid');
  const pending = filtered.filter(p => ['pending', 'pending_verification'].includes(p.status));
  const reset = () => { setSearch(''); setFilters(EMPTY_FILTERS); setDates({ start: '', end: '' }); setPage(1); };
  const hasFilters = Boolean(search || dates.start || dates.end || Object.values(filters).some(Boolean));
  const updateFilter = (key, value) => setFilters(previous => ({ ...previous, [key]: value }));
  const onRefundCount = useCallback(value => setCounts(previous => ({ ...previous, refunds: value })), []);
  const onExceptionCount = useCallback(value => setCounts(previous => ({ ...previous, exceptions: value })), []);
  const onReconciliationCount = useCallback(value => setCounts(previous => ({ ...previous, reconciliation: value })), []);
  const exportPayments = async () => {
    setExporting(true);
    setExportError('');
    try {
      await downloadPaymentExcel(filtered, { filters, dates, search }, sourceLabel);
    } catch (err) {
      logger.error('Payment Excel export failed', { error: err.message });
      setExportError('تعذر تنزيل تقرير Excel. حاول مرة أخرى.');
    } finally {
      setExporting(false);
    }
  };
  if (!allowed) return <section className="payments-workspace" dir="rtl"><div className="payments-empty"><ShieldExclamationIcon /><h2>غير مصرح بالوصول</h2><p>ليس لديك صلاحية الوصول إلى المدفوعات.</p></div></section>;
  const tabs = [
    ['transactions', 'جميع المعاملات', BanknotesIcon],
    ...(canReview ? [
      ['pending_refunds', 'استردادات معلقة', ArrowUturnLeftIcon, counts.refunds],
      ['gateway_financial_exceptions', 'استثناءات مالية', ShieldExclamationIcon, counts.exceptions],
      ['gateway_reconciliation_reviews', 'مراجعة المصالحة', ArrowsRightLeftIcon, counts.reconciliation],
    ] : []),
  ];
  return <section className="payments-workspace" dir="rtl" aria-label="إدارة المدفوعات">
    <header className="payments-heading"><div><p className="payments-eyebrow">الإدارة المالية / سجل المدفوعات</p><h1>تتبع المدفوعات</h1><p>كل دفعة في مكان واحد. ابحث، صفِّ النتائج، وراجع تفاصيلها.</p></div><button className="payments-button" onClick={loadPayments} disabled={loading}><ArrowPathIcon className={loading ? 'payments-spin' : ''} />تحديث البيانات</button></header>
    <nav className="payments-tabs" aria-label="أقسام المدفوعات">{tabs.map(([key, label, Icon, count]) => <button key={key} type="button" aria-pressed={activeTab === key} onClick={() => setActiveTab(key)}><Icon />{label}{typeof count === 'number' && <span className="payments-tab-count">{count}</span>}</button>)}</nav>
    {activeTab === 'transactions' && <>
      <div className="payments-metrics" aria-label="ملخص النتائج المفلترة">
        <article className="payments-metric payments-metric--primary"><div><span>المبالغ المكتملة</span><CheckCircleIcon /></div><strong>{loading || error ? '—' : paymentTotals(completed)}</strong><p>{loading ? 'جاري التحميل' : `${completed.length} دفعة مكتملة ضمن النتائج`}</p></article>
        <article className="payments-metric"><div><span>المعاملات المطابقة</span><BanknotesIcon /></div><strong>{loading || error ? '—' : filtered.length.toLocaleString('en-US')}</strong><p>من {payments.length.toLocaleString('en-US')} معاملة في السجل</p></article>
        <article className="payments-metric"><div><span>بانتظار الدفع أو التحقق</span><ClockIcon /></div><strong>{loading || error ? '—' : paymentTotals(pending)}</strong><p>{pending.length} دفعة ضمن النتائج</p></article>
        <article className="payments-metric"><div><span>بانتظار الاسترداد</span><ArrowUturnLeftIcon /></div><strong>{loading || error ? '—' : paymentTotals(filtered.filter(p => p.status === 'pending_refund'))}</strong><p>طلبات استرداد لم تُستكمل بعد</p></article>
      </div>
      <section className="payments-filters" aria-label="فلاتر المدفوعات">
        <div className="payments-section-title"><h2><FunnelIcon />تصفية المعاملات</h2><button className="payments-text-button" onClick={reset} disabled={!hasFilters}>مسح الفلاتر<XMarkIcon /></button></div>
        <div className="payments-types" role="group" aria-label="نوع الدفعة">{[['', 'كل الأنواع'], ...PAYMENT_TYPES].map(([key, label]) => <button key={key} type="button" aria-pressed={filters.type === key} onClick={() => updateFilter('type', key)}>{label}</button>)}</div>
        <div className="payments-filter-grid">
          <label className="payments-search"><span>البحث عن دفعة</span><div><MagnifyingGlassIcon /><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="اسم العضو، رقم الهاتف، أو رقم العملية" /></div></label>
          <label><span>حالة الدفع</span><select value={filters.status} onChange={event => updateFilter('status', event.target.value)}><option value="">جميع الحالات</option>{PAYMENT_STATUSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label><span>مصدر الدفع</span><select value={filters.source} onChange={event => updateFilter('source', event.target.value)}><option value="">جميع المصادر</option><option value="moyasar">بوابة ميسر</option><option value="other">خارج ميسر</option></select></label>
          <label><span>الدفع بالنيابة</span><select value={filters.onBehalf} onChange={event => updateFilter('onBehalf', event.target.value)}><option value="">كل الدفعات</option><option value="true">بالنيابة عن عضو</option><option value="false">لنفس العضو</option></select></label>
        </div>
        <PaymentDateFilter value={dates} onApply={setDates} resultCount={filtered.length} loading={loading} />
        <p className="payments-filter-hint">الفلاتر تعمل معًا، والأرقام أعلاه تتحدث حسب النتائج. التاريخ هو يوم وصول الدفعة بتوقيت الكويت.</p>
      </section>
      <section className="payments-ledger" aria-label="سجل المعاملات" aria-busy={loading}>
        {exportError && <p className="payments-notice" role="alert">{exportError}</p>}
        <div className="payments-ledger__heading"><div><h2>سجل المعاملات <span>{loading ? '…' : filtered.length}</span></h2><p>المبالغ المكتملة لا تشمل المعلق أو الملغي أو المسترد.</p></div><div className="payments-ledger__actions"><label><span className="payments-sr-only">ترتيب المعاملات</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="latest">الأحدث أولًا</option><option value="oldest">الأقدم أولًا</option><option value="amount">المبلغ: الأعلى أولًا</option></select></label><button className="payments-button" onClick={exportPayments} disabled={exporting || loading || Boolean(error) || !filtered.length}><ArrowDownTrayIcon />{exporting ? 'جاري تجهيز Excel…' : 'تنزيل Excel'}</button></div></div>
        {error ? <div className="payments-empty" role="alert"><ShieldExclamationIcon /><h3>تعذر تحميل البيانات</h3><p>{error}</p><button className="payments-button" onClick={loadPayments}>إعادة المحاولة</button></div> : loading ? <div className="payments-empty" role="status"><ArrowPathIcon className="payments-spin" /><p>جاري تحميل جميع المدفوعات…</p></div> : filtered.length === 0 ? <div className="payments-empty"><MagnifyingGlassIcon /><h3>لا توجد مدفوعات تطابق الفلاتر</h3><p>جرّب تغيير النوع أو الحالة أو الفترة الزمنية.</p>{hasFilters && <button className="payments-button" onClick={reset}>عرض كل المدفوعات</button>}</div> : <>
          <div className="payments-table-scroll"><table className="payments-table"><thead><tr><th>الدفعة / الدافع</th><th>نوع الدفعة</th><th>المبلغ</th><th>حالة الدفع</th><th>المصدر</th><th>تاريخ الوصول</th><th><span className="payments-sr-only">التفاصيل</span></th></tr></thead><tbody>{visible.map(payment => <tr key={payment.id}>
            <td><strong>{payment.payerName}</strong><div className="payments-secondary"><bdi>{payment.displayId}</bdi></div>{payment.payerPhone && <div className="payments-secondary"><bdi>{payment.payerPhone}</bdi></div>}{payment.is_on_behalf && <div className="payments-on-behalf">نيابة عن {payment.beneficiary?.full_name || 'عضو'}</div>}</td>
            <td><span className={`payments-type payments-type--${payment.type}`}>{typeLabel(payment.type)}</span></td>
            <td className="payments-amount"><bdi>{money(payment)}</bdi></td>
            <td><StatusBadge status={payment.status} /></td>
            <td><span className={payment.source === 'moyasar' ? 'payments-source' : 'payments-secondary'}>{sourceLabel(payment.source)}</span></td>
            <td><time dateTime={payment.receivedDate} dir="ltr">{payment.receivedDate || '—'}</time></td>
            <td><button className="payments-view" onClick={() => setSelected(payment)} aria-label={`عرض تفاصيل ${payment.displayId}`}><EyeIcon /><span>التفاصيل</span></button></td>
          </tr>)}</tbody></table></div>
          <footer className="payments-pagination"><p role="status">عرض {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filtered.length)} من {filtered.length} معاملة</p><div><button aria-label="الصفحة السابقة" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1}><ChevronRightIcon /></button><span>صفحة {currentPage} من {pageCount}</span><button aria-label="الصفحة التالية" onClick={() => setPage(currentPage + 1)} disabled={currentPage === pageCount}><ChevronLeftIcon /></button></div></footer>
        </>}
      </section>
    </>}
    {activeTab === 'pending_refunds' && canReview && <PendingRefundReview currentUserRole={user?.role} onCountChange={onRefundCount} />}
    {activeTab === 'gateway_financial_exceptions' && canReview && <GatewayFinancialExceptionsReview currentUserRole={user?.role} onCountChange={onExceptionCount} />}
    {activeTab === 'gateway_reconciliation_reviews' && canReview && <GatewayReconciliationReviewQueue currentUserRole={user?.role} onCountChange={onReconciliationCount} />}
    {selected && <PaymentDetails payment={selected} onClose={() => setSelected(null)} />}
  </section>;
}
export default React.memo(PaymentsTracking);
