import { useEffect, useState } from 'react';
import type { AxiosInstance } from 'axios';

const roleLabels: Record<string, string> = {
  intake: 'استقبال الطلبات', committee: 'لجنة البرنامج', executive: 'المدير التنفيذي',
  institution: 'مسؤول المؤسسة', collections: 'مسؤول التحصيل', auditor: 'المراجع', revoke: 'إلغاء الصلاحية',
};

const policyFields = [
  { key: 'supportTotal', label: 'إجمالي الدعم بالريال', money: true },
  { key: 'supportTranches', label: 'عدد دفعات الدعم' },
  { key: 'maximumPurchase', label: 'سقف قيمة السلعة بالريال', money: true },
  { key: 'requiredSubscriptions', label: 'حد الاشتراكات بالريال', money: true },
  { key: 'lowerFeeThreshold', label: 'سقف الشريحة الأولى بالريال', money: true },
  { key: 'lowerFee', label: 'رسوم الشريحة الأولى بالريال', money: true },
  { key: 'upperFee', label: 'رسوم الشريحة الثانية بالريال', money: true },
  { key: 'maximumMonths', label: 'أقصى مدة للسداد بالأشهر' },
  { key: 'defaultAfterMonths', label: 'مدة التأخر قبل التعثر بالأشهر' },
];

const input = 'block w-full rounded-lg border border-slate-300 bg-white p-2';
const button = 'rounded-lg bg-emerald-900 p-2 font-bold text-white disabled:opacity-50';
type Settings = { policy: Record<string, number>; staff: { user_id: string; role: string }[] };

export default function TayseerSettings({ api }: { api: AxiosInstance }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let current = true;
    api.get<Settings>('/admin/tayseer/settings').then(({ data }) => {
      if (current) setSettings(data);
    }).catch(() => {
      if (current) setMessage('تعذر تحميل الإعدادات.');
    });
    return () => { current = false; };
  }, [api]);

  async function save(path: string, payload: Record<string, string | number>) {
    setWorking(true);
    setMessage('');
    try {
      await api.put(`/admin/tayseer/settings/${path}`, payload);
      const { data } = await api.get<Settings>('/admin/tayseer/settings');
      setSettings(data);
      setMessage('تم حفظ التعديل.');
    } catch (error) {
      const response = error as { response?: { data?: { error?: string } } };
      setMessage(response.response?.data?.error || 'تعذر حفظ التعديل.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl bg-white p-4">
      <h2 className="text-xl font-bold">إعدادات تيسير</h2>
      {message && <p role="status">{message}</p>}
      {settings && (
        <>
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const payload = Object.fromEntries(policyFields.map(({ key, money }) => [
              key, Math.round(Number(form.get(key)) * (money ? 100 : 1)),
            ]));
            void save('policy', payload);
          }}>
            <fieldset className="grid gap-3 sm:grid-cols-3" disabled={working}>
              {policyFields.map(({ key, label, money }) => (
                <label key={key}>{label}
                  <input className={input} name={key} type="number" min={money ? 0 : 1}
                    step={money ? '0.01' : 1} defaultValue={settings.policy[key] / (money ? 100 : 1)} required />
                </label>
              ))}
            </fieldset>
            <button disabled={working} className={button}>حفظ الضوابط</button>
          </form>
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void save('staff', { userId: String(form.get('userId')), role: String(form.get('role')) });
          }}>
            <h3 className="font-bold">صلاحيات فريق تيسير</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              <label>معرف حساب المستخدم<input className={input} name="userId" dir="ltr" required /></label>
              <label>الصلاحية<select className={input} name="role">
                {Object.entries(roleLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
            </div>
            <button disabled={working} className={button}>حفظ الصلاحية</button>
          </form>
          <ul className="space-y-1">{settings.staff.map(member => (
            <li key={member.user_id}>{roleLabels[member.role] || member.role} · <bdi>{member.user_id}</bdi></li>
          ))}</ul>
        </>
      )}
    </section>
  );
}
