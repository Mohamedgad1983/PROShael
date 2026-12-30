import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../utils/apiConfig';
import './WhatsAppQueuePanel.css';

type Settings = { enabled: boolean; batch_size: number; interval_seconds: number };
type Campaign = { campaign_id: string; body: string; scheduled_at: string; total: number; accepted: number; pending: number; failed: number; no_phone?: number };
type ProviderState = { ready?: boolean; code?: string; queued?: number; provider?: string };
type Snapshot = { settings: Settings; worker_enabled: boolean; provider_name?: string; provider?: ProviderState; counts: { status: string; count: number }[]; failure_reasons?: { detail: string; count: number }[]; campaigns: Campaign[] };
const providerLabels: Record<string,string> = { hrwhats:'HRwhats', waslatech:'WaslaTech', ultramsg:'Ultramsg' };
const providerCodeLabels: Record<string,string> = { CONFIGURED:'مُعد للإرسال', NOT_CONFIGURED:'غير مُعد (بيانات الربط ناقصة)' };
const HRWHATS_TEMPLATES = ['alshuail_update','alshuail_announcement','alshuail_staff_alert'];
function describeProvider(snapshot: Snapshot) {
  const key = String(snapshot.provider_name || snapshot.provider?.provider || (snapshot.provider ? 'waslatech' : '')).toLowerCase();
  if (!key) return null;
  return { key, label: providerLabels[key] || key, ready: Boolean(snapshot.provider?.ready),
    code: snapshot.provider?.code, queued: snapshot.provider?.queued };
}
const statusLabels: Record<string,string> = { pending:'بالانتظار',sending:'جارٍ الإرسال',accepted:'قبلها مزود الخدمة',failed:'رفضها مزود الخدمة',no_phone:'أعضاء بدون رقم جوال',unknown:'تحتاج مراجعة',skipped:'مستبعدة بالتفضيلات',cancelled:'ملغاة' };
const call = async (path: string, method = 'GET', body?: object) => {
  const token = localStorage.getItem('auth_token') || localStorage.getItem('token');
  const response = await axios.request({url:`${API_BASE_URL}/admin/whatsapp${path}`,method,data:body,timeout:30000,
    headers:{'Content-Type':'application/json',...(token ? {Authorization:`Bearer ${token}`} : {})}});
  if (!response.data.success) throw new Error(response.data.message || 'تعذر تنفيذ الطلب');
  return response.data;
};

export default function WhatsAppQueuePanel() {
  const [snapshot,setSnapshot] = useState<Snapshot | null>(null);
  const [settings,setSettings] = useState<Settings>({enabled:false,batch_size:50,interval_seconds:60});
  const [message,setMessage] = useState('');
  const [type,setType] = useState('payment_reminder');
  const [schedule,setSchedule] = useState('');
  const [allMembers,setAllMembers] = useState(true);
  const [memberIds,setMemberIds] = useState<string[]>([]);
  const [members,setMembers] = useState<{id:string;name:string}[]>([]);
  const [memberSearch,setMemberSearch] = useState('');
  const [requestId,setRequestId] = useState(() => crypto.randomUUID());
  const [busy,setBusy] = useState(false);
  const [feedback,setFeedback] = useState('');
  const [error,setError] = useState('');
  async function load(updateForm = false) {
    const response = await call(`?fresh=${Date.now()}`);
    if (!response.success) throw new Error(response.message || 'تعذر تحميل الخدمة');
    setSnapshot(response.data);
    if (updateForm) setSettings(response.data.settings);
  }
  useEffect(() => { load(true).catch(e => setError(e.message)); call('/members').then(r=>setMembers(r.data)).catch(e=>setError(e.message)); }, []);
  async function perform(action: () => Promise<void>) {
    setBusy(true); setFeedback(''); setError('');
    try { await action(); await load(); } catch(e) { setError(e instanceof Error ? e.message : 'تعذر حفظ الطلب'); }
    finally { setBusy(false); }
  }
  const changeMessage = (value: string) => { setMessage(value); setRequestId(crypto.randomUUID()); };
  const provider = snapshot ? describeProvider(snapshot) : null;
  return <section className="wa-panel" dir="rtl" aria-labelledby="wa-heading">
    <header><div><span className="wa-eyebrow">التواصل مع أفراد العائلة</span><h2 id="wa-heading">رسائل واتساب</h2><p>رسائل مجدولة ودفعات منتظمة، مع متابعة حالة كل دفعة.</p></div>
      <span className={`wa-state ${snapshot?.settings.enabled ? 'active' : ''}`}>{snapshot?.worker_enabled ? snapshot.settings.enabled ? 'الإرسال مفعّل' : 'الإرسال متوقف' : 'بانتظار تفعيل الخدمة'}</span></header>
    {error && <p role="alert" className="wa-error">{error}</p>}{feedback && <p role="status">{feedback}</p>}
    {provider && <div className={`wa-provider ${provider.ready ? 'ready' : ''}`} role="status">
      <p><strong>مزود واتساب النشط: {provider.label}</strong> · {provider.ready ? (provider.key === 'hrwhats' ? 'مُعد للإرسال' : 'حساب واتساب متصل') : `غير جاهز للإرسال؛ تحقق من إعدادات ${provider.label}.`}
        {provider.code && provider.code !== 'CONFIGURED' && ` · الحالة: ${providerCodeLabels[provider.code] || provider.code}`}
        {typeof provider.queued === 'number' && ` · رسائل في انتظار المزود: ${provider.queued}`}</p>
      {provider.key === 'hrwhats' && <p>يرسل HRwhats الرسائل عبر قوالب معتمدة من Meta فقط: <bdi dir="ltr">{HRWHATS_TEMPLATES.join('، ')}</bdi>. التحديثات (المدفوعات والطلبات) تُرسل بقالب التحديث، والإعلانات والمبادرات وكل الرسائل المرسلة من هذه الصفحة بقالب الإعلان (رسالة تسويقية مدفوعة) أيًا كان نوعها، وتنبيهات فريق المراجعة بقالب تنبيه الفريق. يظهر نص رسالتك داخل القالب.</p>}
    </div>}
    <div className="wa-metrics">{snapshot?.counts.map(item => <div key={item.status}><strong>{item.count.toLocaleString('ar-SA')}</strong><span>{statusLabels[item.status] || item.status}</span></div>)}</div>
    {snapshot?.counts.some(item => item.status === 'no_phone') && <p className="wa-note">الأعضاء بدون رقم جوال لم تُرسل لهم الرسالة لعدم وجود رقم مسجّل. نزّل قائمتهم من صفحة الأعضاء بزر «الأعضاء بدون أرقام» ثم أضف أرقامهم.</p>}
    {!!snapshot?.failure_reasons?.length && <div className="wa-note"><strong>أسباب الرفض كما وردت من مزود الخدمة</strong>
      <ul>{snapshot.failure_reasons.map(item => <li key={item.detail}><bdi dir="auto">{item.detail || 'لم يُسجَّل سبب (رسائل قديمة)'}</bdi> — {item.count.toLocaleString('ar-SA')}</li>)}</ul></div>}
    <div className="wa-columns">
      <form onSubmit={e => { e.preventDefault(); perform(async () => { await call('/settings','PUT',settings); setFeedback('تم حفظ إعدادات الإرسال'); }); }}>
        <h3>تنظيم الإرسال</h3><label>عدد الرسائل في الدفعة<input type="number" min={1} max={100} required value={settings.batch_size} onChange={e=>setSettings({...settings,batch_size:Number(e.target.value)})}/></label>
        <label>الانتظار بين الدفعات بالثواني<input type="number" min={60} max={86400} required value={settings.interval_seconds} onChange={e=>setSettings({...settings,interval_seconds:Number(e.target.value)})}/></label>
        <label className="wa-check"><input type="checkbox" checked={settings.enabled} onChange={e=>setSettings({...settings,enabled:e.target.checked})}/> تفعيل الإرسال / استئنافه</label>
        <p>هذا حد أقصى للإرسال. قد يبطّئ مزود واتساب الإرسال؛ يحتفظ النظام بالرسائل هنا لتقليل انتظار رموز الدخول.</p>
        <button disabled={busy || !snapshot}>حفظ الإعدادات</button>
      </form>
      <form onSubmit={e=>{e.preventDefault();perform(async()=>{
        const result = await call('/campaigns','POST',{body:message,event_type:type,all_members:allMembers,
          member_ids:memberIds,scheduled_at:schedule ? new Date(schedule).toISOString() : null,request_id:requestId});
        setFeedback(`أُضيفت الحملة إلى الطابور (${result.data.count} عضو).`);setMessage('');setRequestId(crypto.randomUUID());
      });}}>
        <h3>رسالة جديدة</h3><label>نوع الرسالة<select value={type} onChange={e=>{setType(e.target.value);setRequestId(crypto.randomUUID());}}>
          <option value="payment_reminder">تذكير بالدفع والاشتراكات</option><option value="payment_receipt">إشعار دفع</option><option value="diya_update">ديات</option><option value="event_invitation">فعاليات ومناسبات</option><option value="general_announcement">إعلان عام</option><option value="news_announcement">إعلان خبر</option><option value="initiative_announcement">إعلان مبادرة</option>
        </select></label>
        <label>نص الرسالة<textarea rows={4} maxLength={4096} required value={message} onChange={e=>changeMessage(e.target.value)} placeholder="اكتب الرسالة وموعد الاستحقاق أو تفاصيل الفعالية…"/></label>
        <label>المستلمون<select value={allMembers ? 'all':'selected'} onChange={e=>{setAllMembers(e.target.value==='all');setRequestId(crypto.randomUUID());}}><option value="all">كل الأعضاء النشطين</option><option value="selected">أعضاء محددون</option></select></label>
        {!allMembers && <fieldset><legend>اختيار الأعضاء ({memberIds.length})</legend>
          <input aria-label="البحث عن عضو" placeholder="ابحث بالاسم…" value={memberSearch} onChange={e=>setMemberSearch(e.target.value)}/>
          <div className="wa-members">{members.filter(m=>m.name.includes(memberSearch)).map(m=><label className="wa-check" key={m.id}>
            <input type="checkbox" checked={memberIds.includes(m.id)} onChange={e=>{setMemberIds(e.target.checked ? [...memberIds,m.id] : memberIds.filter(id=>id!==m.id));setRequestId(crypto.randomUUID());}}/>{m.name}
          </label>)}</div></fieldset>}
        <label>موعد الإرسال (اختياري، بتوقيت جهازك)<input type="datetime-local" value={schedule} onChange={e=>{setSchedule(e.target.value);setRequestId(crypto.randomUUID());}}/></label>
        <p>تُراعى تفضيلات الأعضاء وساعات الهدوء عند الإرسال.</p>
        <button disabled={busy || !snapshot}>{busy ? 'جارٍ الحفظ…' : 'إضافة إلى طابور الإرسال'}</button>
      </form>
    </div>
    <div className="wa-history-heading"><h3>آخر الحملات</h3><button type="button" disabled={busy} onClick={()=>perform(async()=>{})}>تحديث الحالة</button></div>
    {snapshot?.campaigns.length === 0 && <p>لم تُنشأ حملات بعد.</p>}
    <div className="wa-history">{snapshot?.campaigns.map(c=><article key={c.campaign_id}><p>{c.body}</p><span>{new Date(c.scheduled_at).toLocaleString('ar-SA')} · {c.total} عضو</span><p>قبلها المزود: {c.accepted} · بالانتظار: {c.pending} · رفضها المزود أو تحتاج مراجعة: {c.failed}{c.no_phone ? ` · بدون رقم جوال: ${c.no_phone}` : ''}</p>
      {c.pending > 0 && <button disabled={busy} onClick={()=>perform(async()=>{await call(`/campaigns/${c.campaign_id}/cancel`,'POST',{});setFeedback('أُلغي ما تبقى من الحملة.');})}>إلغاء الرسائل المتبقية</button>}</article>)}</div>
  </section>;
}
