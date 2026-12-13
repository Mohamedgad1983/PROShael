import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import TayseerRequestDetail from './TayseerRequestDetail'

const money = new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' })
const showMoney = value => money.format(value / 100)
const button = 'rounded-xl bg-emerald-800 px-4 py-2.5 font-bold text-white disabled:opacity-50'
const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2.5'
const acceptedFiles = 'application/pdf,image/png,image/jpeg,image/webp'
const statuses = {
  submitted: 'مقدم', in_review: 'تحت المراجعة', needs_information: 'مطلوب استكمال بيانات',
  recommended: 'موصى بالموافقة', approved: 'معتمد', purchasing: 'تحت إجراء الشراء',
  purchased: 'تم الشراء', awaiting_contract: 'بانتظار عقد البيع', awaiting_note: 'بانتظار سند لأمر',
  ready: 'جاهز للتسليم', delivered: 'تم التسليم', repaying: 'قائم بالسداد', late: 'متأخر',
  defaulted: 'متعثر', completed: 'مكتمل', rejected: 'مرفوض', cancelled: 'ملغي', draft: 'مسودة',
}

export default function Tayseer() {
  const [intake, setIntake] = useState(null)
  const [section, setSection] = useState('intro')
  const [requests, setRequests] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState('')
  const [working, setWorking] = useState(false)

  useEffect(() => {
    let current = true
    api.get('/tayseer/intake').then(({ data }) => {
      if (current) setIntake(data)
    }).catch(err => {
      if (current) setError(err.response?.data?.error || 'تعذر تحميل برنامج تيسير.')
    })
    return () => { current = false }
  }, [])

  async function viewHistory() {
    setSection('history')
    setRequests(null)
    setError('')
    try {
      const { data } = await api.get('/tayseer/requests')
      setRequests(data)
    } catch (err) {
      setError(err.response?.data?.error || 'تعذر تحميل الطلبات.')
    }
  }

  async function saveDraft(payload) {
    setWorking(true)
    setError('')
    try {
      const { data } = await api.put('/tayseer/draft', payload)
      setIntake(current => ({ ...current, draft: data.fields }))
      setReceipt('تم حفظ بيانات المسودة. أرفق المستندات عند الإرسال.')
    } catch (error) {
      setError(error.response?.data?.error || 'تعذر حفظ المسودة.')
    } finally {
      setWorking(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    const payload = new FormData(event.currentTarget)
    setWorking(true)
    setError('')
    try {
      const { data } = await api.post('/tayseer/requests', payload)
      setReceipt(`تم تقديم طلبك رقم ${data.request_number}.`)
      setIntake(current => ({ ...current, hasOpenRequest: true, draft: null }))
      await viewHistory()
    } catch (err) {
      setError(err.response?.data?.error || 'تعذر إرسال الطلب.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-stone-50 px-4 py-6 text-slate-900">
      <div className="mx-auto max-w-3xl space-y-5">
        <Link className="font-semibold text-emerald-900 underline" to="/dashboard">الصفحة الرئيسية</Link>
        <header className="rounded-2xl bg-gradient-to-bl from-emerald-950 to-teal-800 p-6 text-white">
          <h1 className="text-3xl font-bold">برنامج تيسير</h1>
          <p className="mt-2 leading-relaxed">شراء السلع بالتقسيط لأعضاء صندوق عائلة شعيل.</p>
        </header>
        {error && <p role="alert" className="rounded-lg bg-red-100 p-3 text-red-900">{error}</p>}
        {receipt && <p role="status" className="rounded-lg bg-emerald-100 p-3">{receipt}</p>}
        {!intake && !error && <p role="status">جاري التحميل…</p>}
        {intake && (
          <>
            <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 leading-loose">
              <h2 className="text-xl font-bold">شروط الاستفادة</h2>
              <p>عضوية فعالة، وعملية قائمة واحدة لكل عضو. قيمة الاشتراكات المطلوبة {showMoney(intake.policy.requiredSubscriptions)}.</p>
              <p>قيمة السلعة حتى {showMoney(intake.policy.maximumPurchase)}. السداد خلال {intake.policy.maximumMonths} أشهر كحد أقصى.</p>
              <p>رسوم الخدمة {showMoney(intake.policy.lowerFee)} حتى {showMoney(intake.policy.lowerFeeThreshold)}، و{showMoney(intake.policy.upperFee)} فوق هذا الحد.</p>
              <p className="rounded-lg bg-stone-100 p-3">{intake.notice}</p>
              {intake.warning && <p className="font-semibold text-amber-900">{intake.warning}</p>}
              {intake.hasOpenRequest && <p>يوجد طلب أو تمويل قائم لهذه العضوية.</p>}
              <div className="flex flex-wrap gap-3">
                <button className={button} disabled={working || intake.hasOpenRequest} onClick={() => { setError(''); setSection('form') }}>{intake.draft ? 'متابعة المسودة' : 'تقديم طلب جديد'}</button>
                <button className="rounded-xl border border-emerald-800 px-4 py-2 font-bold text-emerald-900" disabled={working} onClick={viewHistory}>طلباتي السابقة</button>
              </div>
            </section>
            {section === 'form' && <ApplicationForm intake={intake} working={working} onSubmit={submit} onSaveDraft={saveDraft} />}
            {section === 'history' && requests && (
              <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-5">
                <h2 className="text-xl font-bold">طلباتي السابقة</h2>
                {requests.length === 0 && <p>لم تقدّم أي طلبات في تيسير بعد.</p>}
                {requests.map(request => (
                  <article key={request.request_number} className="rounded-lg bg-stone-100 p-3">
                    <h3 className="font-bold">طلب {request.request_number} · {request.goods_type}</h3>
                    <p>{statuses[request.status]} · {showMoney(request.purchase_amount + request.service_fee)}</p>
                    <button type="button" className="font-bold text-emerald-900 underline" aria-expanded={selectedId === request.id} onClick={() => setSelectedId(selectedId === request.id ? null : request.id)}>تفاصيل الطلب</button>
                    {selectedId === request.id && <TayseerRequestDetail id={request.id} onStatus={status => setRequests(list => list.map(item => item.id === request.id ? { ...item, status } : item))} />}
                  </article>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  )
}

function ApplicationForm({ intake, working, onSubmit, onSaveDraft }) {
  const draft = intake.draft || {}
  const [employment, setEmployment] = useState(draft.employment || '')
  const [price, setPrice] = useState(draft.purchasePrice || '')
  const amount = Math.round(Number(price) * 100)
  const { policy } = intake
  const fee = amount <= policy.lowerFeeThreshold ? policy.lowerFee : policy.upperFee
  const canQuote = amount >= 100 && amount <= policy.maximumPurchase

  return (
    <form onSubmit={onSubmit} className="space-y-5 rounded-xl border border-stone-200 bg-white p-5">
      <h2 className="text-xl font-bold">بيانات الطلب</h2>
      <fieldset disabled={working} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>رقم العضوية<input className={field} readOnly value={intake.member.membershipNumber || '—'} /></label>
          <label>رقم الجوال<input className={field} dir="ltr" readOnly value={intake.member.phone || '—'} /></label>
          <label>الاسم كما هو في الهوية الوطنية<input className={field} name="name" defaultValue={draft.name || ''} required maxLength={200} /></label>
          <label>رقم الهوية الوطنية<input className={field} name="nationalId" defaultValue={draft.nationalId || ''} dir="ltr" inputMode="numeric" required maxLength={20} /></label>
          <label>الحالة الوظيفية
            <select className={field} name="employment" required value={employment} onChange={e => setEmployment(e.target.value)}>
              <option value="">اختر</option>
              <option value="employed">موظف</option>
              <option value="unemployed">غير موظف</option>
            </select>
          </label>
          <label>نوع السلعة<input className={field} name="goodsType" defaultValue={draft.goodsType || ''} required maxLength={120} /></label>
          <label>قيمة السلعة بالريال<input className={field} name="purchasePrice" dir="ltr" type="number" min="1" max={policy.maximumPurchase / 100} step="0.01" required value={price} onChange={e => setPrice(e.target.value)} /></label>
          <label>رابط السلعة (اختياري)<input className={field} name="url" defaultValue={draft.url || ''} dir="ltr" type="url" maxLength={2048} /></label>
        </div>
        <label className="block">وصف السلعة<textarea className={field} name="description" defaultValue={draft.description || ''} required maxLength={2000} /></label>
        <label className="block">ملاحظات (اختياري)<textarea className={field} name="notes" defaultValue={draft.notes || ''} maxLength={2000} /></label>
        {canQuote && <input type="hidden" name="acceptedFee" value={fee} />}
        {canQuote && (
          <div className="rounded-lg bg-emerald-50 p-3 leading-relaxed" aria-live="polite">
            <p>قيمة السلعة {showMoney(amount)} · رسوم الخدمة {showMoney(fee)}</p>
            <p className="font-bold">إجمالي الالتزام {showMoney(amount + fee)}</p>
            <p>يُعرض جدول الأقساط بعد اعتماده.</p>
          </div>
        )}
        {employment && (
          <div className="space-y-3">
            <h3 className="font-bold">المرفقات</h3>
            <p>PDF أو صورة. الحد الأقصى لكل ملف ٥ ميغابايت.</p>
            {employment === 'employed' && <Attachment label="تعريف الراتب" name="salary_certificate" />}
            <Attachment label="تقرير سمة" name="simah_report" />
            <Attachment label="كشف حساب آخر ٣ شهور" name="bank_statement" />
          </div>
        )}
        <div className="space-y-3 border-t border-stone-200 pt-4">
          <h3 className="font-bold">الإقرارات</h3>
          <ul className="list-inside list-disc space-y-1">{intake.declarations.map(statement => <li key={statement}>{statement}</li>)}</ul>
          <label className="flex items-center gap-2"><input type="checkbox" name="accepted" value="1" required /> أوافق على الإقرارات</label>
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button disabled={working || !canQuote} className={button}>{working ? 'جاري الإرسال…' : 'إرسال الطلب'}</button>
        <button type="button" disabled={working} className="rounded-xl border border-emerald-800 px-4 py-2 font-bold" onClick={event => {
          const values = new FormData(event.currentTarget.form)
          const fields = ['name', 'nationalId', 'employment', 'goodsType', 'description', 'purchasePrice', 'url', 'notes']
          void onSaveDraft(Object.fromEntries(fields.map(key => [key, values.get(key)])))
        }}>حفظ مسودة</button>
      </div>
    </form>
  )
}

function Attachment({ label, name }) {
  return <label className="block">{label}<input className={field} name={name} type="file" accept={acceptedFiles} required /></label>
}
