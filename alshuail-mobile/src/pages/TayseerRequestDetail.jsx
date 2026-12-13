import { useEffect, useState } from 'react'
import api from '../utils/api'

const currency = new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' })
const money = amount => currency.format(amount / 100)

export default function TayseerRequestDetail({ id, onStatus }) {
  const [detail, setDetail] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [readContract, setReadContract] = useState(false)

  useEffect(() => {
    let current = true
    api.get(`/tayseer/requests/${id}`).then(({ data }) => {
      if (current) setDetail(data)
    }).catch(() => {
      if (current) setError('تعذر تحميل بيانات الطلب.')
    })
    return () => { current = false }
  }, [id])

  async function download() {
    setError('')
    try {
      const { data } = await api.get(`/tayseer/requests/${id}/contract`, { responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60000)
      setReadContract(true)
    } catch {
      setError('تعذر فتح عقد البيع.')
    }
  }

  async function accept(event) {
    event.preventDefault()
    setWorking(true)
    setError('')
    try {
      const { data } = await api.post(`/tayseer/requests/${id}/accept-contract`, { accepted: '1' })
      setDetail(current => ({ ...current, request: { ...current.request, status: data.status, accepted_at: true } }))
      onStatus?.(data.status)
    } catch (error) {
      setError(error.response?.data?.error || 'تعذر تسجيل الموافقة.')
    } finally {
      setWorking(false)
    }
  }

  async function supplement(event) {
    event.preventDefault()
    const payload = new FormData(event.currentTarget)
    if (!payload.get('proof')?.size) payload.delete('proof')
    setWorking(true)
    setError('')
    try {
      const { data } = await api.post(`/tayseer/requests/${id}/supplement`, payload)
      setDetail(current => ({ ...current, request: { ...current.request, status: data.status, status_reason: null } }))
      onStatus?.(data.status)
    } catch (error) {
      setError(error.response?.data?.error || 'تعذر إرسال البيانات الإضافية.')
    } finally {
      setWorking(false)
    }
  }

  async function cancel() {
    if (!window.confirm('هل تريد إلغاء طلب تيسير؟')) return
    setWorking(true)
    setError('')
    try {
      const { data } = await api.post(`/tayseer/requests/${id}/cancel`)
      setDetail(current => ({ ...current, request: { ...current.request, status: data.status, status_reason: null } }))
      onStatus?.(data.status)
    } catch (error) {
      setError(error.response?.data?.error || 'تعذر إلغاء الطلب.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="mt-3 space-y-2 border-t border-stone-200 pt-3">
      {error && <p role="alert">{error}</p>}
      {!detail && !error && <p role="status">جاري التحميل…</p>}
      {detail?.request.status === 'cancelled' && <p role="status">تم إلغاء الطلب.</p>}
      {['submitted', 'in_review', 'needs_information'].includes(detail?.request.status) && (
        <button type="button" disabled={working} className="font-bold text-red-800 underline" onClick={cancel}>إلغاء الطلب</button>
      )}
      {detail?.request.status_reason && <p>{detail.request.status_reason}</p>}
      {detail?.request.status === 'needs_information' && (
        <form onSubmit={supplement} className="space-y-2">
          <label className="block">بيانات الاستكمال<textarea className="block w-full rounded border p-2" name="notes" maxLength={2000} /></label>
          <label className="block">مستند إضافي<input className="block w-full rounded border p-2" name="proof" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" /></label>
          <button className="rounded-lg bg-emerald-900 p-2 text-white" disabled={working}>إعادة إرسال الطلب</button>
        </form>
      )}
      {detail?.request.contract_number && (
        <>
          <h4 className="font-bold">عقد البيع {detail.request.contract_number}</h4>
          <button type="button" className="font-bold text-emerald-900 underline" onClick={download}>عرض عقد البيع</button>
          <h4 className="font-bold">جدول الأقساط</h4>
          <ul>
            {detail.installments.map(item => (
              <li key={item.number} className="py-1">
                القسط {item.number} · <bdi>{item.dueDate}</bdi> · {money(item.amount)} · المتبقي {money(item.amount - item.paid)}
                {item.lastPaidOn && <> · آخر سداد <bdi>{item.lastPaidOn}</bdi></>}
              </li>
            ))}
          </ul>
          {detail.request.status === 'awaiting_contract' && (
            <form onSubmit={accept} className="space-y-2">
              <label className="flex gap-2"><input type="checkbox" required disabled={!readContract || working} /> قرأت عقد البيع وأوافق على العقد وجدول الأقساط.</label>
              <button className="rounded-lg bg-emerald-900 p-2 text-white disabled:opacity-50" disabled={!readContract || working}>تسجيل الموافقة</button>
            </form>
          )}
          {detail.request.accepted_at && <p role="status">تم تسجيل الموافقة على العقد والجدول.</p>}
        </>
      )}
      {detail && !detail.request.contract_number && <p>سيظهر العقد وجدول الأقساط بعد تجهيزهما.</p>}
    </section>
  )
}
