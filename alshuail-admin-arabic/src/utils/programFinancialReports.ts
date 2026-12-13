import type { FinancialReportData, ReportMetric } from '../components/Reports/FinancialReport';
import { reportMoney, reportDate, reportNumber } from '../components/Reports/FinancialReport';
import type { RepaymentPlan } from '../services/financingRepaymentTypes';
import type { LoanRequest } from '../services/loanService';
import type { MarriageRequest } from '../services/marriageSupportService';
import { STATUS_LABELS_AR as loanStatuses } from '../services/loanService';
import { STATUS_LABELS_AR as marriageStatuses } from '../services/marriageSupportService';

export const installmentLabels: Record<string, string> = {
  scheduled: 'مجدول', due: 'مستحق', partially_paid: 'مدفوع جزئياً', paid: 'مدفوع', overdue: 'متأخر',
};
export const repaymentMetrics = (plan: RepaymentPlan): ReportMetric[] => [
  { label: 'إجمالي السداد', value: reportMoney(plan.total_amount), detail: `الرسوم التشغيلية: ${reportMoney(plan.fee_amount)}` },
  { label: 'المبلغ المسدد', value: reportMoney(plan.installments.reduce((sum, row) => sum + Number(row.paid_amount || 0), 0)), detail: 'الدفعات المسجلة على الأقساط' },
  { label: 'المتبقي', value: reportMoney(plan.outstanding_amount), detail: 'ريال سعودي' },
  { label: 'عدد الأقساط', value: reportNumber(plan.installment_count), detail: `مبلغ التمويل: ${reportMoney(plan.principal_amount)}` },
];
export const loanMetrics = (loan: LoanRequest): ReportMetric[] => [
  { label: 'المبلغ المطلوب للسلعة', value: reportMoney(loan.requested_item_amount) },
  { label: 'إجمالي تمويل السلعة', value: reportMoney(loan.total_repayment_amount ?? loan.loan_amount) },
  { label: 'الرسوم التشغيلية', value: reportMoney(loan.financing_fee_amount ?? loan.admin_fee_amount) },
  { label: 'المبلغ المصروف', value: reportMoney(loan.disbursed_amount) },
];
export const marriageMetrics = (request: MarriageRequest): ReportMetric[] => [
  { label: 'مجموع المساهمات', value: reportMoney(request.contributions_sum) },
  { label: 'بعد الخصم', value: reportMoney(request.after_discount) },
  { label: 'الرصيد التنافسي', value: reportMoney(request.competitive_balance) },
  { label: 'المبلغ النهائي', value: reportMoney(request.final_amount) },
];
export function programDetailReport(request: LoanRequest | MarriageRequest, kind: 'loan' | 'marriage'): FinancialReportData {
  const plan = request.repayment_plan;
  return {
    title: kind === 'loan' ? 'تقرير تمويل السلع' : 'تقرير دعم الزواج',
    subtitle: `${request.applicant_name || '—'} · رقم الطلب ${request.sequence_number} · ${kind === 'loan' ? loanStatuses[(request as LoanRequest).status] : marriageStatuses[(request as MarriageRequest).status]}`,
    filename: `${kind}-${request.sequence_number}-report.pdf`,
    metrics: [...(kind === 'loan' ? loanMetrics(request as LoanRequest) : marriageMetrics(request as MarriageRequest)), ...(plan ? repaymentMetrics(plan) : [])],
    tableTitle: plan ? 'جدول الأقساط والمدفوعات' : 'بيانات الطلب',
    note: 'التواريخ بالتقويم الهجري. هذا تقرير مالي للاطلاع.',
    columns: plan ? ['القسط', 'تاريخ الاستحقاق (هجري)', 'قيمة القسط', 'المبلغ المدفوع', 'تاريخ السداد (هجري)', 'الحالة'] : ['العضو', 'رقم الطلب', 'تاريخ الطلب (هجري)', 'الحالة'],
    rows: plan ? plan.installments.map(row => [String(row.installment_number), reportDate(row.due_date), reportMoney(row.amount), reportMoney(row.paid_amount), reportDate(row.paid_at), installmentLabels[row.status] || row.status])
      : [[request.applicant_name || '—', request.sequence_number, reportDate(request.created_at), kind === 'loan' ? loanStatuses[(request as LoanRequest).status] : marriageStatuses[(request as MarriageRequest).status]]],
  };
}

export function programListReport(requests: (LoanRequest | MarriageRequest)[], kind: 'loan' | 'marriage', filter: string): FinancialReportData {
  const total = requests.reduce((sum, row) => sum + Number(kind === 'loan' ? ((row as LoanRequest).total_repayment_amount ?? (row as LoanRequest).loan_amount ?? 0) : ((row as MarriageRequest).final_amount ?? 0)), 0);
  const disbursed = requests.reduce((sum, row) => sum + Number(row.disbursed_amount ?? 0), 0);
  return {
    title: kind === 'loan' ? 'تقرير طلبات تمويل السلع' : 'تقرير طلبات دعم الزواج',
    subtitle: filter || 'جميع الطلبات المعروضة',
    filename: `${kind}-requests-report.pdf`,
    metrics: [
      { label: 'عدد الطلبات', value: reportNumber(requests.length) },
      { label: 'المبلغ المصروف', value: reportMoney(disbursed) },
      { label: 'إجمالي مبالغ الطلبات', value: reportMoney(total), detail: 'حسب القيم المسجلة' },
      { label: 'الطلبات المكتملة', value: reportNumber(requests.filter(row => row.status === 'completed').length) },
    ],
    tableTitle: 'الأعضاء والطلبات',
    note: 'الأرقام والجدول حسب التصفية الحالية. التواريخ بالتقويم الهجري. المبالغ غير المحددة لا تدخل في الإجمالي.',
    columns: ['رقم الطلب', 'اسم العضو', 'مبلغ الطلب', 'المبلغ المصروف', 'تاريخ الطلب (هجري)', 'الحالة'],
    rows: requests.map(row => [row.sequence_number, row.applicant_name || '—', reportMoney(kind === 'loan' ? ((row as LoanRequest).total_repayment_amount ?? (row as LoanRequest).loan_amount) : (row as MarriageRequest).final_amount), reportMoney(row.disbursed_amount), reportDate(row.created_at), kind === 'loan' ? loanStatuses[(row as LoanRequest).status] : marriageStatuses[(row as MarriageRequest).status]]),
  };
}
