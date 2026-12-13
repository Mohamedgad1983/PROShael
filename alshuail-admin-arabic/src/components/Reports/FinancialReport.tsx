import React, { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import './FinancialReport.css';
import { logger } from '../../utils/logger';

export interface ReportMetric {
  label: string;
  value: string;
  detail?: string;
  tone?: 'navy' | 'green' | 'amber' | 'slate';
}
export interface FinancialReportData {
  title: string;
  subtitle?: string;
  filename: string;
  metrics: ReportMetric[];
  progress?: number | null;
  tableTitle: string;
  columns: string[];
  rows: string[][];
  note?: string;
}

export const reportNumber = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  return Number.isFinite(number)
    ? number.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—';
};
export const reportMoney = (value: unknown) => {
  const formatted = reportNumber(value);
  return formatted === '—' ? formatted : `${formatted} ر.س`;
};
export const reportDate = (value?: string | null) => {
  if (!value) return 'غير متوفر';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'غير متوفر'
    : date.toLocaleDateString('ar-SA-u-ca-islamic-umalqura', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Riyadh' });
};
export const paymentMethodLabel = (method: string) => ({
  moyasar: 'ميسر', bank_transfer: 'تحويل بنكي', cash: 'نقداً', card: 'بطاقة بنكية',
  credit_card: 'بطاقة بنكية', apple_pay: 'أبل باي', mada: 'مدى', knet: 'كي نت', online: 'دفع إلكتروني',
}[method] || method || 'غير متوفر');

export const ReportSummary: React.FC<{ metrics: ReportMetric[]; progress?: number | null }> = ({ metrics, progress }) => (
  <div className="financial-report-summary" dir="rtl">
    <div className="financial-report-metrics">
      {metrics.map((metric, index) => (
        <div key={metric.label} role="group" aria-label={metric.label}
          className={`financial-report-metric financial-report-metric--${metric.tone || ['navy', 'green', 'amber', 'slate'][index % 4]}`}>
          <div className="financial-report-metric-label">{metric.label}</div>
          <div className="financial-report-metric-value">{metric.value.endsWith(' ر.س') ? metric.value.slice(0, -4) : metric.value}</div>
          {(metric.detail || metric.value.endsWith(' ر.س')) && <div className="financial-report-metric-detail">{metric.detail || 'ريال سعودي'}</div>}
        </div>
      ))}
    </div>
    {progress !== null && progress !== undefined && Number.isFinite(progress) && (
      <div className="financial-report-progress">
        <div><strong>التقدم نحو الهدف</strong><b dir="ltr">{progress.toFixed(1)}%</b></div>
        <div className="financial-report-track" role="progressbar" aria-label="التقدم نحو الهدف"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(progress, 100))}>
          <span style={{ width: `${Math.max(0, Math.min(progress, 100))}%` }} />
        </div>
      </div>
    )}
  </div>
);

export const ReportPDFButton: React.FC<{ report: FinancialReportData; disabled?: boolean }> = ({ report, disabled }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = async () => {
    setBusy(true);
    setError('');
    try {
      const { exportFinancialReportPDF } = await import('../../utils/financialReportPdf');
      await exportFinancialReportPDF(report);
    } catch (error) {
      logger.error('Financial report export failed', error);
      setError('تعذر إنشاء التقرير. يرجى المحاولة مرة أخرى.');
    } finally {
      setBusy(false);
    }
  };
  return <div className="financial-report-download">
    <button type="button" className="financial-report-pdf-button" onClick={download} disabled={busy || disabled}>
      {busy ? <Loader2 size={17} className="animate-spin" /> : <Download size={17} />}
      {busy ? 'جارٍ إعداد التقرير…' : 'تحميل تقرير PDF'}
    </button>
    {error && <p role="alert" className="financial-report-error">{error}</p>}
  </div>;
};
