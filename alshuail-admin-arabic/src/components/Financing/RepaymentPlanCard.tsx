import { ReportSummary, reportDate } from '../Reports/FinancialReport';
import { repaymentMetrics } from '../../utils/programFinancialReports';
import React from 'react';
import type { RepaymentPlan } from '../../services/financingRepaymentTypes';

interface Props {
  plan: RepaymentPlan;
}

const money = (value: string | number) =>
  `${new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(Number(value) || 0)} ر.س`;

const statusLabels: Record<string, string> = {
  scheduled: 'مجدول',
  active: 'نشط',
  due: 'مستحق',
  partially_paid: 'مدفوع جزئياً',
  paid: 'مدفوع',
  overdue: 'متأخر',
  cancelled: 'ملغي',
};

const statusColors: Record<string, { color: string; background: string }> = {
  scheduled: { color: '#475569', background: '#f1f5f9' },
  active: { color: '#075985', background: '#e0f2fe' },
  due: { color: '#92400e', background: '#fef3c7' },
  partially_paid: { color: '#9a3412', background: '#ffedd5' },
  paid: { color: '#065f46', background: '#d1fae5' },
  overdue: { color: '#991b1b', background: '#fee2e2' },
  cancelled: { color: '#475569', background: '#e2e8f0' },
};

const RepaymentPlanCard: React.FC<Props> = ({ plan }) => (
  <section
    aria-label="جدول الأقساط"
    dir="rtl"
    style={{
      background: 'linear-gradient(145deg, #fffdf7 0%, #ffffff 55%, #f0fdf4 100%)',
      border: '1px solid #d8e7dc',
      borderRadius: 16,
      padding: 18,
      marginBottom: 16,
      boxShadow: '0 8px 24px rgba(15, 71, 49, 0.06)',
    }}
  >
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
      <div>
        <h3 style={{ margin: 0, color: '#123d2d', fontSize: 17 }}>خطة السداد</h3>
        <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: 12 }}>
          {plan.installment_count} أقساط · أول استحقاق {reportDate(plan.first_due_date)}
        </p>
      </div>
      <span style={{
        ...statusColors[plan.status],
        padding: '6px 12px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 700,
      }}>
        {statusLabels[plan.status] || plan.status}
      </span>
    </div>

    <ReportSummary metrics={repaymentMetrics(plan)} />

    <div style={{ overflowX: 'auto', borderRadius: 12, border: '1px solid #e2e8f0' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640, textAlign: 'right' }}>
        <thead>
          <tr style={{ background: '#f8fafc', color: '#475569' }}>
            <th style={th}>القسط</th>
            <th style={th}>تاريخ الاستحقاق (هجري)</th>
            <th style={th}>القيمة</th>
            <th style={th}>المدفوع</th>
            <th style={th}>تاريخ السداد (هجري)</th>
            <th style={th}>الحالة</th>
          </tr>
        </thead>
        <tbody>
          {plan.installments.map((installment) => {
            const colors = statusColors[installment.status] || statusColors.scheduled;
            return (
              <tr key={installment.id} style={{ borderTop: '1px solid #edf2f7' }}>
                <td style={td}>#{installment.installment_number}</td>
                <td style={td}>{reportDate(installment.due_date)}</td>
                <td style={td}>{money(installment.amount)}</td>
                <td style={td}>{money(installment.paid_amount)}</td>
                <td style={td}>{reportDate(installment.paid_at)}</td>
                <td style={td}>
                  <span style={{ ...colors, borderRadius: 999, padding: '4px 9px', fontSize: 11, fontWeight: 700 }}>
                    {statusLabels[installment.status] || installment.status}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </section>
);

const th: React.CSSProperties = { padding: '10px 12px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', fontSize: 12, color: '#1e293b', whiteSpace: 'nowrap' };

export default RepaymentPlanCard;
