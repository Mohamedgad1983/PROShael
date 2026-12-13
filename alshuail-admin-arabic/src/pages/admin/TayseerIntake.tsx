import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import TayseerSaleForm from './TayseerSaleForm';
import TayseerFinance from './TayseerFinance';
import TayseerSettings from './TayseerSettings';
import { API_BASE_URL } from '../../utils/apiConfig';

type RequestRow = {
  id: string;
  request_number: string;
  applicant_name: string;
  membership_number: string;
  status: string;
  goods_type: string;
  purchase_amount: number;
  service_fee: number;
  requires_exception: boolean;
};

type Detail = {
  request: RequestRow & {
    national_id: string;
    maximum_months: number;
    phone: string;
    employment: 'employed' | 'unemployed';
    goods_description: string;
    goods_url?: string;
    member_notes?: string;
    paid_subscriptions: number;
    declarations: { statements: string[] };
  };
  documents: { kind: string }[];
  claims: { action: string; action_date: string; notes: string; actor_name: string }[];
  installments: { number: number; amount: number; dueDate: string; paid: number; lastPaidOn?: string }[];
  events: { actor_name: string; to_status: string; reason?: string; created_at: string }[];
};

const statuses: Record<string, string> = {
  submitted: 'مقدم', in_review: 'تحت المراجعة', needs_information: 'مطلوب استكمال بيانات',
  recommended: 'موصى بالموافقة', approved: 'معتمد', rejected: 'مرفوض',
  purchasing: 'تحت إجراء الشراء', purchased: 'تم الشراء', awaiting_contract: 'بانتظار عقد البيع',
  awaiting_note: 'بانتظار سند لأمر', ready: 'جاهز للتسليم', delivered: 'تم التسليم',
  repaying: 'قائم بالسداد', late: 'متأخر', defaulted: 'متعثر', completed: 'مكتمل',
};
const documents: Record<string, string> = {
  simah_report: 'تقرير سمة', bank_statement: 'كشف حساب آخر ٣ شهور', salary_certificate: 'تعريف الراتب',
  purchase_invoice: 'فاتورة الشراء', sale_contract: 'عقد البيع',
  promissory_note: 'سند لأمر', delivery_receipt: 'إثبات الاستلام',
};
const claimLabels: Record<string, string> = {
  follow_up: 'متابعة المطالبة', note_filed: 'توثيق رفع سند الأمر', authority_evidence: 'إثبات الجهة المختصة',
};

const currency = new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' });
const money = (value: number) => currency.format(value / 100);
const inputClass = 'rounded-lg border border-slate-300 bg-white px-3 py-2';
const buttonClass = 'rounded-lg bg-emerald-900 px-4 py-2 font-bold text-white disabled:opacity-50';

const api = axios.create({ baseURL: API_BASE_URL, timeout: 30000 });
api.interceptors.request.use(config => {
  const token = localStorage.getItem('auth_token') || localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

function errorText(error: unknown) {
  return axios.isAxiosError(error) && typeof error.response?.data?.error === 'string'
    ? error.response.data.error : 'تعذر تنفيذ العملية.';
}

export default function TayseerIntake() {
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [role, setRole] = useState('');
  const [defaulted, setDefaulted] = useState(0);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  const load = useCallback(async (query = '', filter = '') => {
    setWorking(true);
    setError('');
    try {
      const { data } = await api.get('/admin/tayseer/requests', { params: { search: query, status: filter } });
      setRows(data.requests);
      setRole(data.role);
      setDefaulted(data.defaulted || 0);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setWorking(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function open(id: string) {
    setWorking(true);
    setError('');
    try {
      const { data } = await api.get<Detail>(`/admin/tayseer/requests/${id}`);
      setDetail(data);
      setReason('');
    } catch (error) {
      setError(errorText(error));
    } finally {
      setWorking(false);
    }
  }

  async function transition(next: string) {
    if (!detail) return;
    const { id } = detail.request;
    setWorking(true);
    setError('');
    try {
      await api.post(`/admin/tayseer/requests/${id}/status`, { status: next, reason });
      await load(search, status);
      await open(id);
    } catch (error) {
      setError(errorText(error));
      setWorking(false);
    }
  }

  async function submitSale(path: string, payload: FormData) {
    if (!detail) return;
    const { id } = detail.request;
    setWorking(true);
    setError('');
    try {
      await api.post(`/admin/tayseer/requests/${id}/${path}`, payload);
      await load(search, status);
      await open(id);
    } catch (error) {
      setError(errorText(error));
      setWorking(false);
    }
  }

  async function download(id: string, kind: string) {
    setError('');
    try {
      const { data } = await api.get<Blob>(`/admin/tayseer/requests/${id}/documents/${kind}`, { responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      const extension = ({ 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as Record<string, string>)[data.type];
      link.href = url;
      link.download = `${kind}.${extension || 'bin'}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setError(errorText(error));
    }
  }

  const request = detail?.request;
  const actions = request ? reviewActions(role, request.status) : [];

  return (
    <section dir="rtl" lang="ar" className="space-y-5 rounded-2xl bg-stone-50 p-4 text-slate-900 sm:p-6">
      <h1 className="text-2xl font-bold text-emerald-950">طلبات برنامج تيسير</h1>
      {role === 'system' && <TayseerSettings api={api} />}
      {['executive', 'auditor'].includes(role) && <TayseerFinance api={api} role={role} statuses={statuses} />}
      {error && <p role="alert" className="rounded-lg bg-red-100 p-3 text-red-900">{error}</p>}
      {defaulted > 0 && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-100 p-3 font-bold text-amber-950">
          تنبيه: {defaulted} عملية متعثرة تتطلب إجراءات المطالبة.
          <button type="button" className={buttonClass} disabled={working} onClick={() => { setStatus('defaulted'); void load(search, 'defaulted'); }}>عرض المتعثرة</button>
        </p>
      )}
      {working && <p role="status">جاري التحميل…</p>}
      {role !== 'system' && <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void load(search, status); }}>
        <input className={inputClass} aria-label="البحث في الطلبات" placeholder="الاسم أو رقم العضوية أو الطلب" value={search} onChange={event => setSearch(event.target.value)} />
        <select className={inputClass} aria-label="حالة الطلب" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">كل الحالات</option>
          {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button className={buttonClass} disabled={working}>بحث</button>
      </form>}
      <ul className="grid gap-2 sm:grid-cols-2">
        {rows.map(row => (
          <li key={row.id}>
            <button type="button" aria-pressed={request?.id === row.id} disabled={working} onClick={() => void open(row.id)} className="w-full rounded-lg border border-stone-200 bg-white p-3 text-start">
              <span className="block font-bold">طلب {row.request_number} · {row.applicant_name}</span>
              <span>{statuses[row.status] || row.status} · {money(row.purchase_amount + row.service_fee)}</span>
            </button>
          </li>
        ))}
      </ul>
      {role && role !== 'system' && !rows.length && !working && <p>لا توجد طلبات مطابقة.</p>}
      {detail && request && (
        <article className="space-y-4 rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="text-xl font-bold">طلب {request.request_number} · {request.applicant_name}</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <p>العضوية {request.membership_number}</p>
            <p>الهوية <bdi>{request.national_id}</bdi></p>
            <p>الجوال <bdi>{request.phone}</bdi></p>
            <p>{request.employment === 'employed' ? 'موظف' : 'غير موظف'}</p>
            <p>السلعة {request.goods_type} · {money(request.purchase_amount)}</p>
            <p>الرسوم {money(request.service_fee)}</p>
            <p>الاشتراكات المسددة {money(request.paid_subscriptions)}</p>
          </div>
          <p>{request.goods_description}</p>
          {request.goods_url && <a className="break-all underline" href={request.goods_url} target="_blank" rel="noreferrer">رابط السلعة</a>}
          {request.member_notes && <p>{request.member_notes}</p>}
          {request.requires_exception && <p className="rounded-lg bg-amber-100 p-2">يتطلب اعتماد استثناء الاشتراكات.</p>}
          <div className="flex flex-wrap gap-2">
            {detail.documents.map(({ kind }) => <button key={kind} onClick={() => void download(request.id, kind)} className={inputClass}>{documents[kind] || (kind.startsWith('payment_') ? 'إثبات سداد' : kind.startsWith('claim_') ? 'إثبات مطالبة' : kind.startsWith('supplement_') ? 'مستند استكمال' : kind)}</button>)}
          </div>
          <details>
            <summary>الإقرارات المقبولة</summary>
            <ul className="list-inside list-disc">{request.declarations.statements.map(statement => <li key={statement}>{statement}</li>)}</ul>
          </details>
          {actions.length > 0 && (
            <div className="space-y-2">
              <label className="block">سبب الإجراء<textarea className={`${inputClass} block w-full`} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} /></label>
              <div className="flex flex-wrap gap-2">
                {actions.map(action => <button key={action} className={buttonClass} disabled={working} onClick={() => void transition(action)}>{statuses[action]}</button>)}
              </div>
            </div>
          )}
          {detail.installments.length > 0 && (
            <section>
              <h3 className="font-bold">جدول الأقساط</h3>
              <ul className="space-y-1">
                {detail.installments.map(item => (
                  <li key={item.number}>القسط {item.number} · الاستحقاق <bdi>{item.dueDate}</bdi> · القيمة {money(item.amount)} · المسدد {money(item.paid)} · المتبقي {money(item.amount - item.paid)}</li>
                ))}
              </ul>
            </section>
          )}
          <TayseerSaleForm key={`${request.id}:${request.status}`} role={role} status={request.status} working={working} maximumMonths={request.maximum_months} submit={submitSale} />
          {request.status === 'defaulted' && (
            <section className="space-y-2 rounded-lg bg-amber-100 p-3">
              <h3 className="font-bold">إجراءات المطالبة</h3>
              <p>تجاوزت العملية مدة التأخر المحددة، ويتطلب اتخاذ إجراءات المطالبة النظامية ورفع سند لأمر إلى الجهات المختصة لاستيفاء الدين.</p>
              {role === 'collections' && (
                <form className="flex flex-wrap gap-2" onSubmit={event => {
                  event.preventDefault();
                  void submitSale('claims', new FormData(event.currentTarget));
                }}>
                  <select name="action" aria-label="إجراء المطالبة" className={inputClass}>
                    {Object.entries(claimLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                  <input name="actionDate" aria-label="تاريخ الإجراء" type="date" required className={inputClass} />
                  <input name="notes" aria-label="بيان الإجراء" placeholder="بيان الإجراء" required maxLength={2000} className={inputClass} />
                  <input name="proof" aria-label="مستند الإثبات" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className={inputClass} />
                  <button disabled={working} className={buttonClass}>تسجيل الإجراء</button>
                </form>
              )}
            </section>
          )}
          {detail.claims.length > 0 && (
            <ul>{detail.claims.map((claim, index) => <li key={index}>
              {claimLabels[claim.action]} · <bdi>{claim.action_date}</bdi> · {claim.actor_name} · {claim.notes}
            </li>)}</ul>
          )}
          <h3 className="font-bold">سجل الإجراءات</h3>
          <ol className="space-y-1">
            {detail.events.map((event, index) => (
              <li key={index}>{statuses[event.to_status] || event.to_status} · {event.actor_name} · {new Date(event.created_at).toLocaleString('ar-SA')}{event.reason && ` · ${event.reason}`}</li>
            ))}
          </ol>
        </article>
      )}
    </section>
  );
}

function reviewActions(role: string, status: string) {
  if (role === 'intake' && status === 'submitted') return ['in_review'];
  if (role === 'intake' && status === 'in_review') return ['needs_information'];
  if (role === 'committee' && status === 'in_review') return ['recommended'];
  if (role === 'executive' && status === 'in_review') return ['rejected'];
  if (role === 'executive' && status === 'recommended') return ['approved', 'rejected'];
  return [];
}
