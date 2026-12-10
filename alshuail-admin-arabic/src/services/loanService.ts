/**
 * Loan Request Service (طلبات السلف)
 *
 * Wraps the backend's three URL trees:
 *   /api/admin/loans   ← fund staff (super_admin, admin, financial_manager)
 *   /api/brouj/loans   ← brouj_partner (server-side filter applied)
 *   /api/loans/me/:id  ← used here only when an admin/super_admin pretends to be a member
 *
 * Routing decision lives in the controllers — this service just calls the
 * appropriate URL based on the current user's role.
 */

import axios,{ AxiosInstance } from 'axios';
import { API_BASE_URL } from '../utils/apiConfig';
import type { RepaymentPlan } from './financingRepaymentTypes';

const client: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

client.interceptors.request.use((config) => {
  const token = localStorage.getItem('auth_token') || localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ─── types ────────────────────────────────────────────────────────────────────

export type LoanStatus =
  | 'draft'
  | 'submitted'
  | 'under_fund_review'
  | 'approved_by_fund'
  | 'forwarded_to_brouj'
  | 'brouj_processing'
  | 'najiz_uploaded'
  | 'fee_collected'
  | 'ready_for_disbursement'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export interface LoanDocument {
  id: string;
  document_type:
    | 'id_copy'
    | 'salary_certificate'
    | 'financial_statement'
    | 'najiz_acknowledgment'
    | 'fee_receipt';
  signed_url?: string;
  /** @deprecated Legacy responses only; new detail responses use signed_url. */
  file_path?: string;
  file_size?: number;
  file_type?: string;
  original_name?: string;
  uploaded_at?: string;
  uploaded_by?: string;
}

export interface LoanStatusHistoryEntry {
  id: string;
  from_status?: string | null;
  to_status: string;
  note?: string;
  changed_at?: string;
  changed_by_id?: string;
  changed_by_name?: string;
  changed_by_name_ar?: string;
}

export interface LoanRequest {
  id: string;
  sequence_number: string;
  sequence_year: number;
  sequence_in_year: number;
  member_id: string;
  applicant_name: string;
  national_id: string;
  date_of_birth: string;
  employment_type: string;
  monthly_salary: string | number;
  monthly_obligations: string | number;
  requested_item_amount?: string | number | null;
  loan_amount: string | number;
  admin_fee_rate: string | number;
  admin_fee_amount: string | number;
  financing_fee_amount?: string | number | null;
  total_repayment_amount?: string | number | null;
  admin_fee_collected: boolean;
  status: LoanStatus;
  member_phone?: string;
  member_full_name_ar?: string;
  reviewed_by_fund_id?: string | null;
  reviewed_by_fund_at?: string | null;
  fund_review_note?: string | null;
  forwarded_to_brouj_at?: string | null;
  forwarded_by_id?: string | null;
  processed_by_brouj_id?: string | null;
  najiz_uploaded_at?: string | null;
  fee_collected_at?: string | null;
  disbursed_at?: string | null;
  disbursed_amount?: string | number | null;
  rejection_reason?: string | null;
  rejected_at?: string | null;
  rejected_by_id?: string | null;
  cancelled_at?: string | null;
  cancelled_by_id?: string | null;
  created_at: string;
  updated_at: string;
  documents?: LoanDocument[];
  history?: LoanStatusHistoryEntry[];
  repayment_plan?: RepaymentPlan | null;
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
  code?: string;
}

// Filter query for the list endpoint.
export interface LoanListFilters {
  status?: LoanStatus | '';
  year?: number;
  q?: string;
  limit?: number;
  offset?: number;
}

// ─── helpers ──────────────────────────────────────────────────────────────────

/**
 * The current user's role drives whether we hit `/api/admin/loans` or
 * `/api/brouj/loans`. Both endpoints accept the same query params and the
 * server enforces the brouj filter — so this is just URL selection.
 */
export function currentLoanUserRole(): string {
  try {
    const userData = localStorage.getItem('user_data') || localStorage.getItem('user');
    if (userData) {
      const u = JSON.parse(userData);
      return u?.role || u?.user?.role || '';
    }
  } catch {
    // ignore — default to admin path
  }
  return '';
}

function urlBase(): string {
  return currentLoanUserRole() === 'brouj_partner' ? '/brouj/loans' : '/admin/loans';
}

// ─── api ──────────────────────────────────────────────────────────────────────

export const loanService = {
  /** List loans visible to the current user (filtered server-side for brouj). */
  async list(filters: LoanListFilters = {}): Promise<LoanRequest[]> {
    const params: Record<string, unknown> = {};
    if (filters.status) params.status = filters.status;
    if (filters.year) params.year = filters.year;
    if (filters.q) params.q = filters.q;
    if (filters.limit !== undefined) params.limit = filters.limit;
    if (filters.offset !== undefined) params.offset = filters.offset;

    const res = await client.get<ApiEnvelope<LoanRequest[]>>(urlBase(), { params });
    return res.data.data ?? [];
  },

  async getOne(id: string): Promise<LoanRequest | null> {
    const res = await client.get<ApiEnvelope<LoanRequest>>(`${urlBase()}/${id}`);
    return res.data.data ?? null;
  },

  // ─── fund-side actions ───────────────────────────────────────────────────────
  async startReview(id: string): Promise<LoanRequest> {
    const res = await client.post<ApiEnvelope<LoanRequest>>(`/admin/loans/${id}/start-review`);
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل تنفيذ الإجراء');
    }
    return res.data.data;
  },

  async approve(id: string, note?: string): Promise<LoanRequest> {
    const res = await client.post<ApiEnvelope<LoanRequest>>(`/admin/loans/${id}/approve`, { note });
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل تنفيذ الإجراء');
    }
    return res.data.data;
  },

  async reject(id: string, reason: string): Promise<LoanRequest> {
    const res = await client.post<ApiEnvelope<LoanRequest>>(`/admin/loans/${id}/reject`, { reason });
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل تنفيذ الإجراء');
    }
    return res.data.data;
  },

  async forwardToBrouj(id: string): Promise<LoanRequest> {
    const res = await client.post<ApiEnvelope<LoanRequest>>(`/admin/loans/${id}/forward`);
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل تنفيذ الإجراء');
    }
    return res.data.data;
  },

  async recordDisbursement(
    id: string,
    amount: number,
    installmentCount: number,
    firstDueDate: string,
    note?: string
  ): Promise<LoanRequest> {
    const res = await client.post<ApiEnvelope<LoanRequest>>(`/admin/loans/${id}/disburse`, {
      amount,
      installment_count: installmentCount,
      first_due_date: firstDueDate,
      note,
    });
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل تنفيذ الإجراء');
    }
    return res.data.data;
  },

  // ─── Brouj-side actions ──────────────────────────────────────────────────────
  /** Institution decision: approve a forwarded request and start processing. */
  async broujApprove(id: string, note?: string): Promise<LoanRequest> {
    const res = await client.post<ApiEnvelope<LoanRequest>>(`/brouj/loans/${id}/approve`, { note });
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل اعتماد المؤسسة');
    }
    return res.data.data;
  },

  /** Institution decision: reject with a mandatory reason (min 5 chars server-side). */
  async broujReject(id: string, reason: string): Promise<LoanRequest> {
    const res = await client.post<ApiEnvelope<LoanRequest>>(`/brouj/loans/${id}/reject`, { reason });
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل رفض المؤسسة');
    }
    return res.data.data;
  },

  async broujUploadNajiz(id: string, file: File): Promise<LoanRequest> {
    const form = new FormData();
    form.append('najiz_acknowledgment', file);
    const res = await client.post<ApiEnvelope<LoanRequest>>(
      `/brouj/loans/${id}/upload-najiz`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل رفع إقرار ناجز');
    }
    return res.data.data;
  },

  async broujConfirmFee(id: string, file: File): Promise<LoanRequest> {
    const form = new FormData();
    form.append('fee_receipt', file);
    const res = await client.post<ApiEnvelope<LoanRequest>>(
      `/brouj/loans/${id}/confirm-fee`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.message || res.data.error || 'فشل تأكيد المعالجة');
    }
    return res.data.data;
  },
};

// ─── ui helpers ───────────────────────────────────────────────────────────────

export const STATUS_LABELS_AR: Record<LoanStatus, string> = {
  draft: 'مسودة',
  submitted: 'تم الاستلام',
  under_fund_review: 'قيد المراجعة',
  approved_by_fund: 'تمت الموافقة الأولية',
  forwarded_to_brouj: 'محال إلى بروز الريادة',
  brouj_processing: 'وافقت المؤسسة — قيد المعالجة',
  najiz_uploaded: 'تم رفع إقرار ناجز',
  fee_collected: 'تم استكمال المعالجة',
  ready_for_disbursement: 'جاهز للصرف',
  completed: 'تم الصرف',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
};

export const STATUS_COLORS: Record<LoanStatus, string> = {
  draft: '#9CA3AF',
  submitted: '#3B82F6',
  under_fund_review: '#3B82F6',
  approved_by_fund: '#F59E0B',
  forwarded_to_brouj: '#F59E0B',
  brouj_processing: '#F59E0B',
  najiz_uploaded: '#F59E0B',
  fee_collected: '#F59E0B',
  ready_for_disbursement: '#F59E0B',
  completed: '#10B981',
  rejected: '#EF4444',
  cancelled: '#EF4444',
};

export const DOCUMENT_LABELS_AR: Record<string, string> = {
  id_copy: 'صورة الهوية',
  salary_certificate: 'مشهد الراتب',
  financial_statement: 'كشف الحساب / سمة',
  najiz_acknowledgment: 'إقرار ناجز',
  fee_receipt: 'مستند معالجة',
};

export function isFundRole(role?: string): boolean {
  return ['super_admin', 'admin', 'financial_manager'].includes(role || '');
}

/**
 * Statuses the brouj_partner list returns (mirrors the backend's
 * statusFilterForRole), including rejected so institution rejections stay visible.
 */
export const BROUJ_VISIBLE_STATUSES: LoanStatus[] = [
  'forwarded_to_brouj',
  'brouj_processing',
  'najiz_uploaded',
  'fee_collected',
  'ready_for_disbursement',
  'completed',
  'rejected',
];

export function isBroujRole(role?: string): boolean {
  // The backend deliberately allows super_admin to complete the Brouj stage
  // when the fund and the partner workflow are managed by the same operator.
  return role === 'brouj_partner' || role === 'super_admin';
}
