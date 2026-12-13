import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Check, Clock, GitBranch, Plus, RefreshCw, Search, X } from 'lucide-react';
import { API_BASE_URL } from '../../utils/apiConfig';
import './FamilyTreeAdditionRequests.css';

type Candidate = { id: string; full_name: string; membership_number?: string; gender?: string };
type Addition = {
  id: string; requester_member_id: string; requester_name: string; requester_number?: string;
  relation_type: 'lineage' | 'son' | 'daughter' | 'wife'; date_of_birth?: string; is_employed?: boolean; added_on?: string; name_parts: string[]; full_name: string;
  status: 'pending' | 'approved' | 'rejected'; created_at: string; review_note?: string;
  approved_name?: string; anchor_name?: string;
};
const labels = { lineage: 'تسلسل النسب', son: 'ابن', daughter: 'بنت', wife: 'زوجة', pending: 'بانتظار المراجعة', approved: 'تم الاعتماد', rejected: 'مرفوض' };
const endpoint = `${API_BASE_URL}/family-tree/addition-requests`;
async function call(path: string, method = 'GET', data?: object, signal?: AbortSignal) {
  const token = localStorage.getItem('auth_token') || localStorage.getItem('token') || sessionStorage.getItem('token');
  const response = await axios.request({ url: `${endpoint}${path}`, method, data, signal, timeout: 20000,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' } });
  if (!response.data.success) throw new Error(response.data.message || 'تعذر تنفيذ الطلب');
  return response.data.data;
}
const errorText = (error: unknown) => axios.isAxiosError(error) ? error.response?.data?.message || 'تعذر الاتصال بالخادم' : error instanceof Error ? error.message : 'تعذر تنفيذ الطلب';

function MemberChoice({ label, value, onChange, disabled }: { label: string; value: Candidate | null; onChange: (v: Candidate | null) => void; disabled: boolean }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setResults([]); setError('');
    if (search.trim().length < 2 || value) { setLoading(false); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      call(`/admin/members?q=${encodeURIComponent(search)}`, 'GET', undefined, controller.signal)
        .then(setResults).catch(e => { if (!controller.signal.aborted) setError(errorText(e)); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, value]);
  return <fieldset className="fta-member-choice"><legend>{label}</legend>
    {value ? <div className="fta-chosen"><span>{value.full_name} <small>{value.membership_number}</small></span>
      <button type="button" disabled={disabled} onClick={() => { onChange(null); setSearch(''); }}>تغيير</button></div>
      : <><div className="fta-search"><Search size={18} /><input aria-label={label} placeholder="ابحث بالاسم أو رقم العضوية ثم اختر الشخص" value={search} disabled={disabled} onChange={e => setSearch(e.target.value)} /></div>
        {loading && <p role="status">جارٍ البحث…</p>}{error && <p role="alert" className="fta-error">{error}</p>}
        {results.length > 0 && <ul className="fta-options">{results.map(person => <li key={person.id}><button type="button" disabled={disabled} onClick={() => { onChange(person); setResults([]); }}>
          {person.full_name} <small>{person.membership_number}</small></button></li>)}</ul>}
        {!loading && !error && search.trim().length >= 2 && results.length === 0 && <p className="fta-hint">لا توجد نتائج حاليًا</p>}</>}
  </fieldset>;
}

function ReviewForm({ request, onDone, onCancel }: { request: Addition; onDone: () => Promise<void>; onCancel: () => void }) {
  const [parts, setParts] = useState(request.name_parts);
  const anchor: Candidate = { id: request.requester_member_id, full_name: request.requester_name };
  const isLineage = request.relation_type === 'lineage';
  const anchorRole = request.relation_type === 'wife' ? 'husband' : 'father';
  const [mode, setMode] = useState('new');
  const [existing, setExisting] = useState<Candidate | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function review(decision: 'approve' | 'reject') {
    setError('');
    if (decision === 'reject' && !note.trim()) { setError('اكتب سبب الرفض في ملاحظات المراجعة'); return; }
    if (decision === 'approve' && (!anchor || (mode === 'existing' && !existing))) { setError('اختر الأشخاص المطلوب ربطهم قبل الاعتماد'); return; }
    setBusy(true);
    try {
      await call(`/admin/${request.id}/review`, 'POST', { decision, note, name_parts: parts.map(p => p.trim()),
        anchor_member_id: isLineage ? undefined : anchor.id, anchor_role: isLineage ? undefined : anchorRole, existing_member_id: mode === 'existing' ? existing?.id : undefined,
        });
      await onDone();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <form className="fta-review" aria-label={`مراجعة طلب ${request.full_name}`} onSubmit={e => { e.preventDefault(); review('approve'); }}>
    <h3>مراجعة الأسماء وتحديد الربط</h3>
    <p>صاحب الطلب: <strong>{request.requester_name}</strong>. الصلة المطلوبة به: <strong>{labels[request.relation_type]}</strong>.</p>
    {!isLineage && <fieldset><legend>تسجيل الشخص</legend><div className="fta-radio">
      <label><input type="radio" name={`mode-${request.id}`} checked={mode === 'new'} disabled={busy} onChange={() => setMode('new')} /> إضافة شخص جديد</label>
      <label><input type="radio" name={`mode-${request.id}`} checked={mode === 'existing'} disabled={busy} onChange={() => setMode('existing')} /> ربط شخص موجود</label>
    </div></fieldset>}
    {mode === 'existing' ? <MemberChoice label="الشخص الموجود المراد إضافته" value={existing} onChange={setExisting} disabled={busy} />
      : <fieldset><legend>تسلسل الأسماء</legend><div className="fta-name-grid">{parts.map((part, index) => <label key={index}>
        {index === 0 ? 'اسم الشخص' : index === 1 ? 'اسم الأب' : index === 2 ? 'اسم الجد' : `اسم الجد ${index - 1}`}
        <input required maxLength={80} value={part} disabled={busy} onChange={e => setParts(parts.map((old, i) => i === index ? e.target.value : old))} />
      </label>)}</div><div className="fta-inline-actions"><button type="button" disabled={busy || parts.length >= 64} onClick={() => setParts([...parts, ''])}><Plus size={16} /> إضافة اسم جد</button>
        {parts.length > 1 && <button type="button" disabled={busy} onClick={() => setParts(parts.slice(0, -1))}>حذف آخر خانة</button>}</div></fieldset>}
    <p className="fta-hint">{isLineage ? 'اعتماد التسلسل كاملًا حتى شعيل يفتح إضافة الأسرة للعضو. الأجداد سجلات شجرة فقط.' : `سيُربط الفرد بصاحب الطلب: ${request.requester_name}.`}</p>
    {request.date_of_birth && <p>تاريخ الميلاد: {request.date_of_birth.slice(0, 10)}</p>}
    {request.is_employed !== null && request.is_employed !== undefined && <p>موظف: {request.is_employed ? 'نعم' : 'لا'}</p>}
    {!isLineage && <p className="fta-preview">{request.relation_type === 'son' && request.is_employed
      ? `عضو مشترك من تاريخ الإضافة ${request.added_on?.slice(0,10) || ''}، دون اشتراكات سابقة.`
      : 'إضافة للشجرة فقط؛ لا تُنشأ عضوية اشتراك جديدة.'}</p>}
    <label>ملاحظات المراجعة / سبب الرفض<textarea rows={3} maxLength={1000} value={note} disabled={busy} onChange={e => setNote(e.target.value)} /></label>
    {error && <p className="fta-error" role="alert">{error}</p>}
    <div className="fta-actions"><button className="fta-approve" type="submit" disabled={busy || !anchor || (mode === 'existing' && !existing)}><Check size={18} />{busy ? 'جارٍ الحفظ…' : 'اعتماد وإضافة للشجرة'}</button>
      <button className="fta-reject" type="button" disabled={busy} onClick={() => review('reject')}><X size={18} /> رفض الطلب</button>
      <button type="button" disabled={busy} onClick={onCancel}>إغلاق المراجعة</button></div>
  </form>;
}

export default function FamilyTreeAdditionRequests({ onReviewed }: { onReviewed?: () => void }) {
  const [items, setItems] = useState<Addition[]>([]);
  const [status, setStatus] = useState('pending');
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  async function load() {
    setLoading(true); setError('');
    try { setItems(await call(`/admin?status=${status}`)); }
    catch (e) { setError(errorText(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { setSelected(null); load(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  return <section className="fta-panel" dir="rtl" aria-labelledby="family-addition-heading">
    <header><div><span className="fta-eyebrow"><GitBranch size={16} /> شجرة العائلة</span><h2 id="family-addition-heading">طلبات إضافة العائلة</h2>
      <p>اعتماد تسلسل النسب حتى شعيل، ثم مراجعة إضافات الأسرة واستحقاق عضوية الأبناء.</p></div>
      <button type="button" aria-label="تحديث طلبات العائلة" disabled={loading} onClick={load}><RefreshCw size={18} /> تحديث</button></header>
    <div className="fta-toolbar"><label>حالة الطلب<select aria-label="حالة الطلب" value={status} onChange={e => setStatus(e.target.value)}><option value="pending">بانتظار المراجعة</option><option value="approved">تم الاعتماد</option><option value="rejected">مرفوض</option><option value="all">كل الطلبات</option></select></label>
      <span>{items.length.toLocaleString('ar-SA')} طلب</span></div>
    {error && <p role="alert" className="fta-error">{error}</p>}{feedback && <p role="status" className="fta-feedback">{feedback}</p>}
    {loading ? <p role="status">جارٍ تحميل الطلبات…</p> : !error && items.length === 0 ? <div className="fta-empty"><Clock size={30} /><h3>لا توجد طلبات في هذه القائمة</h3><p>ستظهر هنا الطلبات التي يقدمها الأعضاء من التطبيق.</p></div> :
      <div className="fta-list">{items.map(request => <article className="fta-request" key={request.id}>
        <div className="fta-request-heading"><div><span className="fta-relation">{labels[request.relation_type]}</span><h3>{request.full_name}</h3><p>مقدم الطلب: {request.requester_name} · {request.requester_number || 'بدون رقم عضوية'}</p>
          <time dateTime={request.created_at}>{new Date(request.created_at).toLocaleString('ar-KW')}</time></div>
          <span className={`fta-status ${request.status}`}>{labels[request.status]}</span></div>
        {request.status === 'pending' ? selected === request.id ? <ReviewForm request={request} onCancel={() => setSelected(null)} onDone={async () => { setSelected(null); setFeedback('تم حفظ قرار المراجعة'); onReviewed?.(); await load(); }} />
          : <button className="fta-open" type="button" onClick={() => { setSelected(request.id); setFeedback(''); }}>مراجعة وتحديد النسب</button>
          : <div className="fta-result">{request.approved_name && <p>الاسم المعتمد: {request.approved_name}{request.anchor_name ? ` · مرتبط بـ ${request.anchor_name}` : ''}</p>}{request.review_note && <p>{request.review_note}</p>}</div>}
      </article>)}</div>}
  </section>;
}
