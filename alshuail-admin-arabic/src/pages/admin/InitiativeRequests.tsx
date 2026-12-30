/**
 * «الطلبات» — approval requests of marriage-committee initiatives.
 *
 * One page for every role in the chain (committee chair, executive director,
 * financial manager, board chair). The server decides what each role sees and
 * which actions it may take; this page only renders them.
 */
import axios from 'axios';
import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { ReportPDFButton, reportMoney, FinancialReportData } from '../../components/Reports/FinancialReport';
import { API_BASE_URL } from '../../utils/apiConfig';
import './InitiativeRequests.css';

type Stage = 'committee' | 'executive' | 'finance' | 'board' | 'closed';

interface RequestRow {
  id: string;
  serial_number: string;
  title_ar?: string | null;
  title_en?: string | null;
  beneficiary_name_ar?: string | null;
  description_ar?: string | null;
  status: string;
  target_amount: number | string | null;
  current_amount: number | string | null;
  created_at: string;
  request_stage: Stage;
  request_stage_at?: string | null;
  awaiting_me?: boolean;
}

interface RequestEvent {
  id: string;
  action: string;
  from_stage: Stage | null;
  to_stage: Stage;
  actor_name: string | null;
  actor_role: string;
  reason: string | null;
  created_at: string;
  attachment: { kind: string; name: string; type: string; size: number; url: string } | null;
}

interface Contributor {
  id: string;
  amount: number;
  contributed_at: string | null;
  full_name: string | null;
  membership_number: string | null;
}

interface RequestDetail {
  request: RequestRow;
  allowed_actions: string[];
  events: RequestEvent[];
  contributors: Contributor[];
  contributors_total: number;
}

export const STAGE_LABELS: Record<Stage, string> = {
  committee: 'لدى رئيس لجنة الزواج',
  executive: 'لدى المدير التنفيذي',
  finance: 'لدى القيادي المالي',
  board: 'لدى رئيس مجلس الأمناء',
  closed: 'محفوظ'
};

const ROLE_LABELS: Record<string, string> = {
  marriage_committee_chair: 'رئيس لجنة الزواج',
  executive_director: 'المدير التنفيذي',
  financial_manager: 'القيادي المالي',
  super_admin: 'رئيس مجلس الأمناء',
  admin: 'رئيس مجلس الأمناء'
};

const EVENT_LABELS: Record<string, string> = {
  assigned_to_committee: 'إنشاء المبادرة وتحويلها إلى رئيس لجنة الزواج',
  forwarded_to_executive: 'تحويل إلى المدير التنفيذي',
  executive_approved: 'موافقة المدير التنفيذي وإرفاق خطاب الصرف',
  executive_rejected: 'رفض المدير التنفيذي',
  finance_forwarded: 'إرفاق مستند الصرف والتحويل إلى رئيس المجلس',
  finance_rejected: 'رفض القيادي المالي',
  board_saved: 'اطلاع رئيس مجلس الأمناء وحفظ الطلب',
  board_returned: 'إعادة من رئيس مجلس الأمناء'
};

const ATTACHMENT_LABELS: Record<string, string> = {
  disbursement_letter: 'خطاب الصرف',
  payment_voucher: 'سند الصرف',
  transfer_receipt: 'إيصال التحويل'
};

const NEGATIVE_EVENTS = new Set(['executive_rejected', 'finance_rejected', 'board_returned']);
const API_ORIGIN = API_BASE_URL.replace(/\/api\/?$/, '');
const ACCEPTED_FILES = '.pdf,.jpg,.jpeg,.png,.webp';

const dateOnly = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { dateStyle: 'medium' }).format(date);
};

const dateTime = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

const errorMessage = (error: unknown, fallback: string) =>
  (axios.isAxiosError(error) && (error.response?.data?.error as string)) || fallback;

const titleOf = (row: RequestRow) => row.title_ar || row.title_en || 'مبادرة';

// ---------------------------------------------------------------------------

const ActionPanel: React.FC<{
  detail: RequestDetail;
  onDone: (message: string) => void;
}> = ({ detail, onDone }) => {
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState('transfer_receipt');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actions = detail.allowed_actions;

  if (actions.length === 0) return null;

  const run = async (action: string, options: { needsReason?: boolean; needsFile?: boolean; kind?: string } = {}) => {
    setError(null);
    if (options.needsReason && reason.trim().length < 5) {
      setError('اكتب السبب بوضوح قبل المتابعة');
      return;
    }
    if (options.needsFile && !file) {
      setError('إرفاق المستند إلزامي قبل المتابعة');
      return;
    }
    const form = new FormData();
    form.append('action', action);
    if (reason.trim()) form.append('reason', reason.trim());
    if (options.kind) form.append('attachment_kind', options.kind);
    if (options.needsFile && file) form.append('attachment', file);
    setBusy(true);
    try {
      const response = await axios.post(
        `${API_BASE_URL}/initiative-requests/${detail.request.id}/actions`,
        form,
        { headers: authHeaders() }
      );
      onDone(response.data?.message || 'تم تنفيذ الإجراء');
    } catch (requestError) {
      setError(errorMessage(requestError, 'تعذر تنفيذ الإجراء'));
    } finally {
      setBusy(false);
    }
  };

  const has = (action: string) => actions.includes(action);
  const needsFile = has('executive_approve') || has('finance_forward');
  const needsReason = has('executive_reject') || has('finance_reject') || has('board_return');

  return (
    <section className="ireq-card ireq-no-print" aria-labelledby="ireq-actions-title">
      <h2 id="ireq-actions-title" style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>الإجراء المطلوب منك</h2>
      {error && <div role="alert" className="ireq-alert ireq-alert-error">{error}</div>}

      {needsFile && (
        <div style={{ marginBottom: 14 }}>
          {has('finance_forward') && (
            <div className="ireq-row" style={{ marginBottom: 8 }}>
              <label htmlFor="ireq-kind" className="ireq-muted">نوع المستند</label>
              <select id="ireq-kind" className="ireq-input" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="transfer_receipt">إيصال التحويل</option>
                <option value="payment_voucher">سند الصرف</option>
              </select>
            </div>
          )}
          <label htmlFor="ireq-file" className="ireq-field-label" style={{ display: 'block' }}>
            {has('executive_approve') ? 'خطاب الصرف (إلزامي للموافقة)' : 'سند الصرف أو إيصال التحويل (إلزامي للتحويل)'}
          </label>
          <input
            id="ireq-file"
            type="file"
            accept={ACCEPTED_FILES}
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </div>
      )}

      {needsReason && (
        <div style={{ marginBottom: 14 }}>
          <label htmlFor="ireq-reason" className="ireq-field-label" style={{ display: 'block' }}>
            {has('board_return') ? 'أسباب الإعادة (إلزامية عند الإعادة)' : 'سبب الرفض (إلزامي عند الرفض)'}
          </label>
          <textarea
            id="ireq-reason"
            className="ireq-input ireq-textarea"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}

      <div className="ireq-row">
        {has('forward_to_executive') && (
          <button type="button" className="ireq-btn ireq-btn-primary" disabled={busy}
            onClick={() => {
              if (window.confirm('تحويل الطلب إلى المدير التنفيذي؟ لن تتمكن من إضافة مساهمين بعد التحويل.')) {
                run('forward_to_executive');
              }
            }}>
            تحويل إلى المدير التنفيذي
          </button>
        )}
        {has('executive_approve') && (
          <button type="button" className="ireq-btn ireq-btn-primary" disabled={busy}
            onClick={() => run('executive_approve', { needsFile: true })}>
            موافقة
          </button>
        )}
        {has('executive_reject') && (
          <button type="button" className="ireq-btn ireq-btn-danger" disabled={busy}
            onClick={() => run('executive_reject', { needsReason: true })}>
            رفض
          </button>
        )}
        {has('finance_forward') && (
          <button type="button" className="ireq-btn ireq-btn-primary" disabled={busy}
            onClick={() => run('finance_forward', { needsFile: true, kind })}>
            تحويل إلى رئيس المجلس للاطلاع
          </button>
        )}
        {has('finance_reject') && (
          <button type="button" className="ireq-btn ireq-btn-danger" disabled={busy}
            onClick={() => run('finance_reject', { needsReason: true })}>
            رفض
          </button>
        )}
        {has('board_save') && (
          <button type="button" className="ireq-btn ireq-btn-primary" disabled={busy}
            onClick={() => run('board_save')}>
            حفظ
          </button>
        )}
        {has('board_return') && (
          <button type="button" className="ireq-btn ireq-btn-danger" disabled={busy}
            onClick={() => run('board_return', { needsReason: true })}>
            إعادة
          </button>
        )}
      </div>
    </section>
  );
};

// ---------------------------------------------------------------------------

const RequestDetailView: React.FC<{
  id: string;
  onBack: (changed: boolean) => void;
}> = ({ id, onBack }) => {
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await axios.get(`${API_BASE_URL}/initiative-requests/${id}`, { headers: authHeaders() });
      setDetail(response.data);
    } catch (requestError) {
      setDetail(null);
      setError(errorMessage(requestError, 'تعذر تحميل الطلب'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const contributorsReport = useMemo<FinancialReportData | null>(() => {
    if (!detail) return null;
    const { request, contributors, contributors_total: total } = detail;
    return {
      title: `كشف المساهمين — ${titleOf(request)}`,
      subtitle: `رقم الطلب ${request.serial_number} · تاريخ الإنشاء ${dateOnly(request.created_at)}`,
      filename: `contributors-${request.serial_number}`,
      metrics: [
        { label: 'عدد المساهمين', value: String(contributors.length), tone: 'navy' },
        { label: 'إجمالي المبالغ', value: reportMoney(total), tone: 'green' }
      ],
      tableTitle: 'أسماء المساهمين',
      columns: ['م', 'الاسم', 'رقم العضوية', 'مبلغ المساهمة', 'التاريخ'],
      rows: contributors.map((row, index) => [
        String(index + 1),
        row.full_name || '—',
        row.membership_number || '—',
        reportMoney(row.amount),
        dateOnly(row.contributed_at)
      ]),
      note: `الإجمالي: ${reportMoney(total)}`
    };
  }, [detail]);

  if (loading) return <div className="ireq-page"><p className="ireq-muted">جارٍ التحميل…</p></div>;
  if (error || !detail) {
    return (
      <div className="ireq-page">
        <button type="button" className="ireq-btn ireq-btn-plain" onClick={() => onBack(changed)}>← العودة للطلبات</button>
        <div role="alert" className="ireq-alert ireq-alert-error" style={{ marginTop: 14 }}>{error || 'الطلب غير موجود'}</div>
      </div>
    );
  }

  const { request, events, contributors } = detail;
  const attachments = events.filter((event) => event.attachment);

  return (
    <div className="ireq-page ireq-print">
      <div className="ireq-row ireq-no-print" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
        <button type="button" className="ireq-btn ireq-btn-plain" onClick={() => onBack(changed)}>← العودة للطلبات</button>
        <div className="ireq-row">
          <button type="button" className="ireq-btn ireq-btn-plain" onClick={() => window.print()}>طباعة مراحل العمل</button>
          {contributorsReport && <ReportPDFButton report={contributorsReport} disabled={contributors.length === 0} />}
        </div>
      </div>

      {notice && <div role="status" className="ireq-alert ireq-alert-ok ireq-no-print">{notice}</div>}

      <section className="ireq-card">
        <div className="ireq-row" style={{ justifyContent: 'space-between' }}>
          <h1 className="ireq-title">{titleOf(request)}</h1>
          <span className={`ireq-pill ${request.request_stage === 'closed' ? 'ireq-pill-closed' : ''}`}>
            {STAGE_LABELS[request.request_stage]}
          </span>
        </div>
        <div className="ireq-grid" style={{ marginTop: 14 }}>
          <div><div className="ireq-field-label">الرقم التسلسلي</div><div className="ireq-field-value ireq-serial">{request.serial_number}</div></div>
          <div><div className="ireq-field-label">تاريخ الإنشاء</div><div className="ireq-field-value">{dateOnly(request.created_at)}</div></div>
          <div><div className="ireq-field-label">المستفيد</div><div className="ireq-field-value">{request.beneficiary_name_ar || '—'}</div></div>
          <div><div className="ireq-field-label">المبلغ المحصّل</div><div className="ireq-field-value">{reportMoney(request.current_amount)}</div></div>
          <div><div className="ireq-field-label">المبلغ المستهدف</div><div className="ireq-field-value">{request.target_amount == null ? '—' : reportMoney(request.target_amount)}</div></div>
        </div>
        {request.description_ar && <p style={{ marginTop: 12, lineHeight: 1.8 }}>{request.description_ar}</p>}
      </section>

      <ActionPanel
        detail={detail}
        onDone={(message) => { setNotice(message); setChanged(true); load(); }}
      />

      <section className="ireq-card" aria-labelledby="ireq-log-title">
        <h2 id="ireq-log-title" style={{ fontSize: 18, fontWeight: 800, marginBottom: 14 }}>سجل حركة الطلب</h2>
        {events.map((event, index) => (
          <div
            key={event.id}
            className={`ireq-step ${NEGATIVE_EVENTS.has(event.action) ? 'ireq-step-reject' : 'ireq-step-ok'}`}
          >
            <div style={{ fontWeight: 800 }}>{index + 1}. {EVENT_LABELS[event.action] || event.action}</div>
            <div className="ireq-muted">
              {event.actor_name || '—'} ({ROLE_LABELS[event.actor_role] || event.actor_role}) · {dateTime(event.created_at)}
            </div>
            {event.reason && <div className="ireq-reason">السبب: {event.reason}</div>}
            {event.attachment && (
              <div style={{ marginTop: 6, fontSize: 13 }}>
                المرفق: {ATTACHMENT_LABELS[event.attachment.kind] || event.attachment.kind}
              </div>
            )}
          </div>
        ))}
      </section>

      {attachments.length > 0 && (
        <section className="ireq-card ireq-no-print" aria-labelledby="ireq-files-title">
          <h2 id="ireq-files-title" style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>الإيصالات والمرفقات</h2>
          {attachments.map((event) => event.attachment && (
            <div key={event.id} className="ireq-row" style={{ justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
              <div>
                <div style={{ fontWeight: 700 }}>{ATTACHMENT_LABELS[event.attachment.kind] || event.attachment.kind}</div>
                <div className="ireq-muted">{event.attachment.name} · {dateTime(event.created_at)}</div>
              </div>
              <a
                className="ireq-btn ireq-btn-plain"
                href={`${API_ORIGIN}${event.attachment.url}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                فتح للطباعة
              </a>
            </div>
          ))}
        </section>
      )}

      <section className="ireq-card" aria-labelledby="ireq-contributors-title">
        <h2 id="ireq-contributors-title" style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>
          كشف المساهمين ({contributors.length})
        </h2>
        {contributors.length === 0 ? (
          <p className="ireq-muted">لا توجد مساهمات معتمدة حتى الآن.</p>
        ) : (
          <table className="ireq-table">
            <thead>
              <tr><th>م</th><th>الاسم</th><th>رقم العضوية</th><th>مبلغ المساهمة</th><th>التاريخ</th></tr>
            </thead>
            <tbody>
              {contributors.map((row, index) => (
                <tr key={row.id}>
                  <td>{index + 1}</td>
                  <td>{row.full_name || '—'}</td>
                  <td>{row.membership_number || '—'}</td>
                  <td>{reportMoney(row.amount)}</td>
                  <td>{dateOnly(row.contributed_at)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3} style={{ fontWeight: 800 }}>إجمالي المبالغ</td>
                <td colSpan={2} style={{ fontWeight: 800 }}>{reportMoney(detail.contributors_total)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </section>
    </div>
  );
};

// ---------------------------------------------------------------------------

const InitiativeRequests: React.FC = () => {
  const [scope, setScope] = useState<'inbox' | 'all'>('inbox');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [inboxCount, setInboxCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await axios.get(`${API_BASE_URL}/initiative-requests`, {
        headers: authHeaders(),
        params: { scope, q: search.trim() || undefined, from: from || undefined, to: to || undefined }
      });
      setRows(response.data?.requests || []);
      setInboxCount(response.data?.inbox_count || 0);
    } catch (requestError) {
      setRows([]);
      setError(errorMessage(requestError, 'تعذر تحميل الطلبات'));
    } finally {
      setLoading(false);
    }
  }, [scope, search, from, to]);

  // Typing in the search box reloads after a short pause.
  useEffect(() => {
    const timer = window.setTimeout(load, 300);
    return () => window.clearTimeout(timer);
  }, [load]);

  if (openId) {
    return <RequestDetailView id={openId} onBack={(changed) => { setOpenId(null); if (changed) load(); }} />;
  }

  return (
    <div className="ireq-page">
      <h1 className="ireq-title">الطلبات</h1>
      <p className="ireq-muted" style={{ marginBottom: 16 }}>
        طلبات اعتماد مبادرات لجنة الزواج: من رئيس اللجنة إلى المدير التنفيذي ثم القيادي المالي ثم رئيس مجلس الأمناء.
      </p>

      <div className="ireq-card">
        <div className="ireq-row" style={{ marginBottom: 12 }}>
          <button type="button" className="ireq-btn ireq-tab" aria-pressed={scope === 'inbox'} onClick={() => setScope('inbox')}>
            بانتظار إجرائي ({inboxCount})
          </button>
          <button type="button" className="ireq-btn ireq-tab" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
            كل الطلبات
          </button>
        </div>
        <div className="ireq-row">
          <input
            className="ireq-input"
            style={{ flex: '1 1 220px' }}
            type="search"
            placeholder="بحث بالرقم التسلسلي أو اسم المبادرة"
            aria-label="بحث بالرقم التسلسلي أو اسم المبادرة"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label className="ireq-muted" htmlFor="ireq-from">من</label>
          <input id="ireq-from" className="ireq-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <label className="ireq-muted" htmlFor="ireq-to">إلى</label>
          <input id="ireq-to" className="ireq-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>

      {error && <div role="alert" className="ireq-alert ireq-alert-error">{error}</div>}

      <div className="ireq-card" style={{ padding: 0, overflowX: 'auto' }}>
        <table className="ireq-table">
          <thead>
            <tr>
              <th>الرقم التسلسلي</th><th>المبادرة</th><th>المستفيد</th><th>تاريخ الإنشاء</th><th>المحصّل</th><th>المرحلة</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={6} className="ireq-muted">جارٍ التحميل…</td></tr>}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={6} className="ireq-muted">
                {scope === 'inbox' ? 'لا توجد طلبات بانتظار إجرائك.' : 'لا توجد طلبات مطابقة.'}
              </td></tr>
            )}
            {!loading && rows.map((row) => (
              <tr
                key={row.id}
                className="ireq-click"
                tabIndex={0}
                onClick={() => setOpenId(row.id)}
                onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(row.id); }}
              >
                <td className="ireq-serial">{row.serial_number}</td>
                <td style={{ fontWeight: 700 }}>{titleOf(row)}</td>
                <td>{row.beneficiary_name_ar || '—'}</td>
                <td>{dateOnly(row.created_at)}</td>
                <td>{reportMoney(row.current_amount)}</td>
                <td>
                  <span className={`ireq-pill ${row.awaiting_me ? 'ireq-pill-mine' : ''} ${row.request_stage === 'closed' ? 'ireq-pill-closed' : ''}`}>
                    {STAGE_LABELS[row.request_stage]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default InitiativeRequests;
