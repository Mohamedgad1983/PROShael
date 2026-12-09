import { useState } from 'react';
import type { AxiosInstance } from 'axios';
import { ReportPDFButton, ReportSummary, reportNumber } from '../../components/Reports/FinancialReport';

type Movement = {
  id: string; kind: string; tranche?: number; amount: number;
  effective_date: string; reference: string; notes?: string;
};

type Support = {
  contracted: number; tranches: number; received: number; returned: number;
  partnershipTerms?: { reference: string; terms: string; approvedAt: string };
  adjustments: number; used: number; collected: number; remaining: number; movements: Movement[];
};

type ReportRow = {
  request_number: string; applicant_name: string; status: string; purchase_amount: number;
  service_fee: number; collected: string; overdue: string; submitted_at: string;
};

type Report = { rows: ReportRow[]; summary: Record<string, number> };

const supportLabels: Record<string, string> = {
  contracted: 'إجمالي الدعم المعتمد', received: 'الدعم المستلم', used: 'المبالغ المستخدمة',
  collected: 'الأقساط المحصلة', returned: 'المبالغ المستردة للداعم', adjustments: 'التسويات',
  remaining: 'رصيد الدعم المحسوب',
};
const reportLabels: Record<string, string> = {
  ...supportLabels, requests: 'عدد الطلبات', approved: 'الطلبات المعتمدة', open: 'العمليات القائمة',
  sales: 'إجمالي المبيعات', fees: 'رسوم الخدمة المستحقة', feesCollected: 'رسوم الخدمة المحصلة', scheduled: 'إجمالي الأقساط المجدولة',
  overdue: 'المتأخرات', defaulted: 'العمليات المتعثرة', completed: 'العمليات المكتملة',
};
const countKeys = new Set(['requests', 'approved', 'open', 'defaulted', 'completed']);
const columns = ['رقم الطلب', 'الاسم', 'الحالة', 'قيمة السلعة', 'رسوم الخدمة', 'المبالغ المحصلة', 'المتأخرات', 'تاريخ التقديم'];
const format = new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' });
const money = (amount: number | string) => format.format(Number(amount) / 100);
const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2';
const button = 'rounded-lg bg-emerald-900 px-4 py-2 text-white disabled:opacity-50';
const movementLabels: Record<string, string> = { received: 'استلام دفعة', returned: 'ردّ للداعم', adjustment: 'تسوية' };

export default function TayseerFinance({ api, role, statuses }: {
  api: AxiosInstance; role: string; statuses: Record<string, string>;
}) {
  const [support, setSupport] = useState<Support | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [period, setPeriod] = useState({ from: '', to: '' });
  const [kind, setKind] = useState('received');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (error) {
      const response = error as { response?: { data?: { error?: string } } };
      setError(response.response?.data?.error || 'تعذر تنفيذ العملية.');
    } finally {
      setBusy(false);
    }
  }

  const rows = report?.rows.map(row => [
    row.request_number, row.applicant_name, statuses[row.status] || row.status, money(row.purchase_amount),
    money(row.service_fee), money(row.collected), money(row.overdue), row.submitted_at.slice(0, 10),
  ]) || [];
  const metrics = report ? Object.entries(report.summary).map(([key, value]) => ({
    label: reportLabels[key], value: countKeys.has(key) ? reportNumber(value) : money(value),
  })) : [];

  return (
    <section className="space-y-4 rounded-xl bg-white p-4">
      <h2 className="text-xl font-bold">الدعم والتقارير</h2>
      {error && <p role="alert">{error}</p>}
      <button className={button} disabled={busy} onClick={() => void run(async () => {
        const response = await api.get<Support>('/admin/tayseer/support');
        setSupport(response.data);
      })}>عرض سجل الدعم المسترد</button>
      {support && (
        <>
          <ReportSummary metrics={Object.entries(supportLabels).map(([key, label]) => ({
            label, value: money(support[key as keyof Omit<Support, 'movements' | 'tranches' | 'partnershipTerms'>]),
          }))} />
          <ul className="space-y-1">
            {support.movements.map(item => <li key={item.id}>
              {movementLabels[item.kind]} {item.tranche ?? ''} · {money(item.amount)} · {item.effective_date.slice(0, 10)} · {item.reference} {item.notes}
            </li>)}
          </ul>
          {support.partnershipTerms && (
            <div className="rounded-lg bg-stone-100 p-3">
              <h3 className="font-bold">شروط استرداد الدعم المعتمدة · {support.partnershipTerms.reference}</h3>
              <p className="whitespace-pre-wrap">{support.partnershipTerms.terms}</p>
            </div>
          )}
          {role === 'executive' && (
            <form className="grid gap-2" onSubmit={event => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void run(async () => {
                await api.put('/admin/tayseer/support/partnership', {
                  reference: form.get('reference'), terms: form.get('terms'), approved: form.get('approved') === 'on',
                });
                const response = await api.get<Support>('/admin/tayseer/support');
                setSupport(response.data);
              });
            }}>
              <label>مرجع عقد الشراكة<input name="reference" className={`${control} block w-full`} maxLength={200} required defaultValue={support.partnershipTerms?.reference} /></label>
              <label>شروط استرداد الدعم<textarea name="terms" className={`${control} block w-full`} maxLength={6000} required defaultValue={support.partnershipTerms?.terms} /></label>
              <label className="flex gap-2"><input name="approved" type="checkbox" required /> اعتماد شروط استرداد الدعم المسجلة</label>
              <button className={`${button} justify-self-start`} disabled={busy}>حفظ شروط عقد الشراكة</button>
            </form>
          )}
          {role === 'executive' && (
            <form className="flex flex-wrap gap-2" onSubmit={event => {
              event.preventDefault();
              const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
              void run(async () => {
                await api.post('/admin/tayseer/support', payload);
                const response = await api.get<Support>('/admin/tayseer/support');
                setSupport(response.data);
              });
            }}>
              <select name="kind" aria-label="نوع الحركة" className={control} value={kind} onChange={event => setKind(event.target.value)}>
                {Object.entries(movementLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              {kind === 'received' && <input name="tranche" aria-label="رقم الدفعة" placeholder="رقم الدفعة" className={control} type="number" min={1} max={support.tranches} required />}
              <input name="amount" aria-label="المبلغ بالريال" placeholder="المبلغ بالريال" className={control} type="number" step="0.01" required />
              <input name="effectiveDate" aria-label="تاريخ الحركة" className={control} type="date" required />
              <input name="reference" aria-label="المرجع" placeholder="المرجع" className={control} maxLength={200} required />
              <input name="notes" aria-label="الملاحظات" placeholder="الملاحظات" className={control} maxLength={2000} required={kind === 'adjustment'} />
              <button className={button} disabled={busy}>تسجيل حركة الدعم</button>
            </form>
          )}
        </>
      )}
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          const response = await api.get<Report>('/admin/tayseer/reports', { params: period });
          setReport(response.data);
        });
      }}>
        <label>تقديم الطلب من<input className={`${control} block`} type="date" value={period.from} onChange={event => setPeriod({ ...period, from: event.target.value })} /></label>
        <label>إلى<input className={`${control} block`} type="date" value={period.to} onChange={event => setPeriod({ ...period, to: event.target.value })} /></label>
        <button className={button} disabled={busy}>عرض التقرير</button>
      </form>
      {report && (
        <>
          <ReportSummary metrics={metrics} />
          <div className="flex flex-wrap gap-2">
            <ReportPDFButton report={{
              title: 'تقرير برنامج تيسير', filename: 'tayseer-report.pdf', metrics, columns, rows,
              tableTitle: 'الطلبات والأقساط', note: 'الفترة حسب تاريخ تقديم الطلب. الأرصدة حتى وقت استخراج التقرير.',
            }} />
            <button className={button} disabled={busy} onClick={() => void run(async () => {
              const { exportWorkbook } = await import('../../utils/excelExport');
              await exportWorkbook([
                { name: 'المؤشرات', data: [['المؤشر', 'القيمة'], ...metrics.map(item => [item.label, item.value])] },
                { name: 'الطلبات', data: [columns, ...rows] },
              ], 'tayseer-report.xlsx');
            })}>تصدير Excel</button>
          </div>
        </>
      )}
    </section>
  );
}
