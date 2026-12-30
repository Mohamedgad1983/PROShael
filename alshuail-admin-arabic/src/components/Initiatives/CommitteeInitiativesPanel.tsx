/**
 * Initiatives assigned to the signed-in committee chair's committee. Each one
 * opens its report, where the chair records the members who paid by transfer.
 */
import axios from 'axios';
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { API_BASE_URL } from '../../utils/apiConfig';

interface CommitteeInitiative {
    id: string;
    serial_number?: string | null;
    request_stage?: string | null;
    title_ar?: string | null;
    title_en?: string | null;
    status: string;
    current_amount: number | string | null;
    pending_count: number;
}

const money = (value: number | string | null) =>
    `${Number(value || 0).toLocaleString('en-US')} ر.س`;

const CommitteeInitiativesPanel = () => {
    const navigate = useNavigate();
    const [initiatives, setInitiatives] = useState<CommitteeInitiative[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            try {
                const token = localStorage.getItem('token');
                const response = await axios.get(`${API_BASE_URL}/initiatives-enhanced/committee/mine`, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (!cancelled) setInitiatives(response.data?.initiatives || []);
            } catch {
                if (!cancelled) setError('تعذر تحميل مبادرات اللجنة');
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, []);

    return (
        <section
            aria-labelledby="committee-initiatives-title"
            style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 16, padding: 20, marginBottom: 24 }}
        >
            <h2 id="committee-initiatives-title" style={{ fontSize: 18, fontWeight: 700, color: '#1e293b', marginBottom: 4 }}>
                مبادرات لجنة الزواج
            </h2>
            <p style={{ fontSize: 13, color: '#64748b', marginBottom: 14 }}>
                افتح المبادرة لإضافة من دفع بحوالة بنكية. الإضافة تُرسل للإدارة للاعتماد.
                بعد اكتمال الخطوات حوّل الطلب إلى المدير التنفيذي من صفحة «الطلبات».
            </p>

            {loading && <p style={{ color: '#64748b', fontSize: 14 }}>جارٍ التحميل…</p>}
            {error && <p role="alert" style={{ color: '#b91c1c', fontSize: 14, fontWeight: 700 }}>{error}</p>}
            {!loading && !error && initiatives.length === 0 && (
                <p style={{ color: '#64748b', fontSize: 14 }}>لا توجد مبادرات محوّلة للجنة حالياً.</p>
            )}

            <div style={{ display: 'grid', gap: 10 }}>
                {initiatives.map((initiative) => (
                    <div
                        key={initiative.id}
                        style={{
                            display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
                            gap: 12, border: '1px solid #e5e7eb', borderRadius: 12, padding: '12px 16px'
                        }}
                    >
                        <div>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>
                                {initiative.title_ar || initiative.title_en || 'مبادرة'}
                            </div>
                            <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
                                {initiative.serial_number && <span dir="ltr">{initiative.serial_number}</span>}
                                {initiative.serial_number && ' · '}
                                تم جمع {money(initiative.current_amount)}
                                {initiative.pending_count > 0 && ` · ${initiative.pending_count} بانتظار الاعتماد`}
                                {initiative.status === 'completed' && ' · مكتملة'}
                                {initiative.request_stage && initiative.request_stage !== 'committee' && ' · تم تحويل الطلب'}
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => navigate(`/admin/marriage-support/initiatives/${initiative.id}/report`)}
                            style={{
                                background: '#059669', color: '#fff', border: 0, borderRadius: 10,
                                padding: '9px 18px', fontWeight: 700, cursor: 'pointer'
                            }}
                        >
                            فتح وإضافة مساهمين
                        </button>
                    </div>
                ))}
            </div>
        </section>
    );
};

export default CommitteeInitiativesPanel;
