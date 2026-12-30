/**
 * Records a contribution that a member paid by bank transfer outside the app.
 * The transfer receipt is mandatory: the backend archives it under the member
 * and approves the contribution in the same step.
 */
import axios from 'axios';
import { Loader2 } from 'lucide-react';
import React, { useMemo, useState } from 'react';

import { API_BASE_URL } from '../../utils/apiConfig';

export interface ManualContributionMember {
    id: string;
    full_name?: string;
    full_name_en?: string;
    membership_number?: string;
}

interface Props {
    initiativeId: string;
    initiativeTitle: string;
    members: ManualContributionMember[];
    /** Committee chair: the entry waits for a financial reviewer. */
    pendingReview?: boolean;
    onClose: () => void;
    onSaved: (message: string) => void;
}

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

const todayIso = () => {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
    return local.toISOString().slice(0, 10);
};

const newRequestId = () => (
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
            Math.floor(Math.random() * 16).toString(16))
);

const memberName = (member: ManualContributionMember) =>
    member.full_name || member.full_name_en || 'عضو العائلة';

const ManualContributionDialog = ({ initiativeId, initiativeTitle, members, pendingReview = false, onClose, onSaved }: Props) => {
    // One id per opened form: a repeated submit returns the first record.
    const [requestId] = useState(newRequestId);
    const [search, setSearch] = useState('');
    const [memberId, setMemberId] = useState('');
    const [amount, setAmount] = useState('');
    const [paymentDate, setPaymentDate] = useState(todayIso);
    const [receipt, setReceipt] = useState<File | null>(null);
    const [notes, setNotes] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const selectedMember = members.find((member) => member.id === memberId) || null;

    const matches = useMemo(() => {
        const term = search.trim().toLowerCase();
        if (!term) return [];
        return members
            .filter((member) =>
                memberName(member).toLowerCase().includes(term)
                || String(member.membership_number || '').toLowerCase().includes(term))
            .slice(0, 8);
    }, [members, search]);

    const handleReceipt = (file: File | null) => {
        setError(null);
        if (file && !RECEIPT_TYPES.includes(file.type)) {
            setReceipt(null);
            setError('صيغة الإيصال غير مدعومة. استخدم JPG أو PNG أو WebP أو PDF.');
            return;
        }
        if (file && file.size > MAX_RECEIPT_BYTES) {
            setReceipt(null);
            setError('حجم صورة الإيصال أكبر من 10 ميجابايت.');
            return;
        }
        setReceipt(file);
    };

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (saving) return;

        const numericAmount = Number(amount);
        if (!selectedMember) return setError('اختر العضو المساهم من نتائج البحث.');
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) return setError('أدخل مبلغ المساهمة.');
        if (!paymentDate || paymentDate > todayIso()) return setError('تاريخ الحوالة لا يكون في المستقبل.');
        if (!receipt) return setError('أرفق صورة إيصال الحوالة.');

        const form = new FormData();
        form.append('member_id', selectedMember.id);
        form.append('amount', String(numericAmount));
        form.append('payment_method', 'bank_transfer');
        form.append('payment_date', paymentDate);
        form.append('client_request_id', requestId);
        if (notes.trim()) form.append('notes', notes.trim());
        form.append('receipt', receipt);

        setSaving(true);
        setError(null);
        try {
            const token = localStorage.getItem('token');
            const response = await axios.post(
                `${API_BASE_URL}/initiatives-enhanced/${initiativeId}/manual-contributions`,
                form,
                { headers: { Authorization: `Bearer ${token}` } }
            );
            onSaved(response.data?.message || (pendingReview ? 'تمت إضافة المساهمة وإرسالها للاعتماد' : 'تمت إضافة المساهمة واعتمادها'));
        } catch (requestError) {
            setError(
                axios.isAxiosError(requestError)
                    ? requestError.response?.data?.error || 'تعذر تسجيل المساهمة، حاول مرة أخرى'
                    : 'تعذر تسجيل المساهمة، حاول مرة أخرى'
            );
        } finally {
            setSaving(false);
        }
    };

    const fieldClass = 'w-full rounded-xl border border-slate-300 px-4 py-2.5 text-right text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100';
    const labelClass = 'mb-1.5 block text-sm font-extrabold text-slate-800';

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" dir="rtl">
            <form
                onSubmit={handleSubmit}
                role="dialog"
                aria-modal="true"
                aria-labelledby="manual-contribution-title"
                className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            >
                <div className="border-b border-slate-200 px-6 py-4">
                    <h2 id="manual-contribution-title" className="text-xl font-extrabold text-slate-900">
                        {pendingReview ? 'إضافة مساهم' : 'إضافة مساهمة يدوية'}
                    </h2>
                    <p className="mt-1 text-sm leading-6 text-slate-600">
                        لمن دفع بحوالة بنكية خارج التطبيق في «{initiativeTitle}».{' '}
                        {pendingReview ? 'تُرسل المساهمة للإدارة للاعتماد.' : 'تُعتمد المساهمة فور الحفظ.'}
                    </p>
                </div>

                <div className="space-y-4 overflow-y-auto px-6 py-5">
                    <div>
                        <label htmlFor="manual-contribution-member" className={labelClass}>
                            العضو المساهم <span className="text-red-600">*</span>
                        </label>
                        {selectedMember ? (
                            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5">
                                <span className="font-bold text-slate-900">
                                    {memberName(selectedMember)}
                                    {selectedMember.membership_number && (
                                        <span className="mr-2 text-sm font-normal text-slate-600" dir="ltr">
                                            {selectedMember.membership_number}
                                        </span>
                                    )}
                                </span>
                                <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => { setMemberId(''); setSearch(''); }}
                                    className="text-sm font-bold text-emerald-800 hover:underline"
                                >
                                    تغيير
                                </button>
                            </div>
                        ) : (
                            <>
                                <input
                                    id="manual-contribution-member"
                                    type="text"
                                    autoFocus
                                    value={search}
                                    onChange={(event) => setSearch(event.target.value)}
                                    placeholder="ابحث بالاسم أو رقم العضوية"
                                    className={fieldClass}
                                />
                                {search.trim() && (
                                    <ul className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-slate-200">
                                        {matches.length === 0 && (
                                            <li className="px-4 py-3 text-sm text-slate-500">لا يوجد عضو بهذا الاسم</li>
                                        )}
                                        {matches.map((member) => (
                                            <li key={member.id}>
                                                <button
                                                    type="button"
                                                    onClick={() => { setMemberId(member.id); setError(null); }}
                                                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right hover:bg-slate-50"
                                                >
                                                    <span className="font-medium text-slate-900">{memberName(member)}</span>
                                                    <span className="text-sm text-slate-500" dir="ltr">
                                                        {member.membership_number || ''}
                                                    </span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </>
                        )}
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                            <label htmlFor="manual-contribution-amount" className={labelClass}>
                                المبلغ (ر.س) <span className="text-red-600">*</span>
                            </label>
                            <input
                                id="manual-contribution-amount"
                                type="number"
                                inputMode="decimal"
                                min="1"
                                step="0.01"
                                dir="ltr"
                                value={amount}
                                disabled={saving}
                                onChange={(event) => setAmount(event.target.value)}
                                className={fieldClass}
                            />
                        </div>
                        <div>
                            <label htmlFor="manual-contribution-date" className={labelClass}>
                                تاريخ الحوالة <span className="text-red-600">*</span>
                            </label>
                            <input
                                id="manual-contribution-date"
                                type="date"
                                max={todayIso()}
                                value={paymentDate}
                                disabled={saving}
                                onChange={(event) => setPaymentDate(event.target.value)}
                                className={fieldClass}
                            />
                        </div>
                    </div>

                    <div>
                        <label htmlFor="manual-contribution-method" className={labelClass}>طريقة الدفع</label>
                        <select id="manual-contribution-method" value="bank_transfer" disabled className={fieldClass}>
                            <option value="bank_transfer">حوالة بنكية</option>
                        </select>
                        <p className="mt-1.5 text-xs leading-5 text-slate-500">
                            الإضافة اليدوية للحوالات البنكية فقط؛ النقد غير مقبول.
                        </p>
                    </div>

                    <div>
                        <label htmlFor="manual-contribution-receipt" className={labelClass}>
                            صورة إيصال الحوالة <span className="text-red-600">*</span>
                        </label>
                        <input
                            id="manual-contribution-receipt"
                            type="file"
                            accept=".jpg,.jpeg,.png,.webp,.pdf"
                            disabled={saving}
                            onChange={(event) => handleReceipt(event.target.files?.[0] || null)}
                            className="block w-full text-sm text-slate-700 file:ml-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-4 file:py-2 file:font-bold file:text-slate-800 hover:file:bg-slate-200"
                        />
                        <p className="mt-1.5 text-xs leading-5 text-slate-500">JPG أو PNG أو WebP أو PDF، حتى 10 ميجابايت.</p>
                    </div>

                    <div>
                        <label htmlFor="manual-contribution-notes" className={labelClass}>ملاحظات</label>
                        <textarea
                            id="manual-contribution-notes"
                            rows={2}
                            maxLength={500}
                            value={notes}
                            disabled={saving}
                            onChange={(event) => setNotes(event.target.value)}
                            className={`${fieldClass} resize-none`}
                        />
                    </div>

                    {error && (
                        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold leading-6 text-red-800">
                            {error}
                        </div>
                    )}
                </div>

                <div className="flex flex-col-reverse gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 sm:flex-row sm:justify-end">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 font-bold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        إلغاء
                    </button>
                    <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 font-extrabold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                        {saving ? 'جارٍ الحفظ…' : (pendingReview ? 'حفظ وإرسال للاعتماد' : 'حفظ واعتماد المساهمة')}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default ManualContributionDialog;
