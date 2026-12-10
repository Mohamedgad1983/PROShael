import React,{ useCallback,useEffect,useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { API_BASE_URL } from '../../utils/apiConfig';
import { emptyExpenseForm, getExpenseErrorMessage, parseExpenseApiResponse } from '../../utils/expenseApi';
import { logger } from '../../utils/logger';
import ErrorDisplay from '../Common/ErrorDisplay';
import LoadingSpinner from '../Common/LoadingSpinner';
import FundBalanceCard from '../FundBalanceCard';
import ExpenseVoucher from './ExpenseVoucher';

import './ExpenseManagement.css';

const ExpenseManagement = ({ dateFilter, onExpenseChange }) => {
  const { user, token, hasPermission } = useAuth();

  // Check permissions on component mount (only after user is loaded)
  useEffect(() => {
    // Wait for user to be loaded before checking permissions
    if (!user) return;

    // Allow access for super_admin, admin, financial_manager, and operational_manager roles
    const userRole = user?.role;
    const hasAccess = userRole === 'super_admin' ||
                      userRole === 'admin' ||
                      userRole === 'financial_manager' ||
                      userRole === 'operational_manager' ||
                      hasPermission('view_finances') ||
                      hasPermission('manage_finances') ||
                      user?.permissions?.all_access === true;

    if (!hasAccess) {
      setError({
        message_ar: 'ليس لديك صلاحية لعرض أو إدارة المصروفات',
        retryable: false
      });
    }
  }, [hasPermission, user]);
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const [lastFetchTime, setLastFetchTime] = useState(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortOrder, setSortOrder] = useState('desc');
  const [showVoucher, setShowVoucher] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState(null);
  const [createdExpense, setCreatedExpense] = useState(null);

  // Fund balance state for validation
  const [fundBalance, setFundBalance] = useState(null);
  const [balanceExceeded, setBalanceExceeded] = useState(false);

  const [newExpense, setNewExpense] = useState(emptyExpenseForm);

  const [categories] = useState([
    { value: 'operations', label_ar: 'تشغيلية', label_en: 'Operations' },
    { value: 'activities', label_ar: 'أنشطة', label_en: 'Activities' },
    { value: 'diya', label_ar: 'دية داخلية', label_en: 'Internal Diya' },
    { value: 'maintenance', label_ar: 'صيانة', label_en: 'Maintenance' },
    { value: 'utilities', label_ar: 'مرافق', label_en: 'Utilities' },
    { value: 'supplies', label_ar: 'مستلزمات', label_en: 'Supplies' },
    { value: 'travel', label_ar: 'سفر', label_en: 'Travel' },
    { value: 'marketing', label_ar: 'تسويق', label_en: 'Marketing' },
    { value: 'other', label_ar: 'أخرى', label_en: 'Other' }
  ]);

  // Fetch fund balance for expense validation
  const fetchFundBalance = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/fund/balance`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setFundBalance(data.data);
        }
      }
    } catch (err) {
      logger.error('Error fetching fund balance:', { error: err });
    }
  }, [token]);

  // Fetch balance when form is opened
  useEffect(() => {
    if (showCreateForm) {
      fetchFundBalance();
    }
  }, [showCreateForm, fetchFundBalance]);

  // Check if expense amount exceeds balance
  useEffect(() => {
    if (fundBalance && newExpense.amount) {
      const amount = parseFloat(newExpense.amount);
      const balance = parseFloat(fundBalance.current_balance);
      setBalanceExceeded(amount > balance);
    } else {
      setBalanceExceeded(false);
    }
  }, [newExpense.amount, fundBalance]);

  const fetchExpenses = useCallback(async (isRetry = false) => {
    // Prevent rapid successive calls
    const now = Date.now();
    if (lastFetchTime && (now - lastFetchTime) < 1000 && !isRetry) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (dateFilter.hijri_month) params.append('hijri_month', dateFilter.hijri_month);
      if (dateFilter.hijri_year) params.append('hijri_year', dateFilter.hijri_year);
      if (statusFilter !== 'all') params.append('status', statusFilter);
      if (categoryFilter !== 'all') params.append('category', categoryFilter);
      params.append('sort_by', sortBy);
      params.append('sort_order', sortOrder);
      if (searchTerm) params.append('search', searchTerm);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000); // 15s timeout

      const response = await fetch(`${API_BASE_URL}/expenses?${params}`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      const data = await parseExpenseApiResponse(response);
      if (data.success) {
        setExpenses(data.data?.expenses || data.data || []); // Handle both structures
        setRetryCount(0); // Reset retry count on success
        setLastFetchTime(now);
      } else {
        throw new Error(data.message_ar || 'خطأ في تحميل المصروفات');
      }
    } catch (error) {
      logger.error('Error fetching expenses:', { error });

      let errorMessage = 'خطأ في الاتصال بالخادم';

      if (error.name === 'AbortError') {
        errorMessage = 'انتهت مهلة الاتصال. يرجى المحاولة مرة أخرى.';
      } else if (error.status === 401) {
        errorMessage = 'انتهت صلاحية جلسة العمل. يرجى تسجيل الدخول مرة أخرى.';
      } else if (error.status === 403) {
        errorMessage = 'ليس لديك صلاحية لعرض المصروفات.';
      } else if (error.status === 429) {
        errorMessage = 'تم تجاوز الحد الأقصى للطلبات. يرجى الانتظار قليلاً.';
      } else if (error.status >= 500) {
        errorMessage = 'خطأ في الخادم. يرجى المحاولة لاحقاً.';
      } else if (error.message) {
        errorMessage = error.message;
      }

      setError({
        message_ar: errorMessage,
        originalError: error,
        retryable: error.status !== 401 && error.status !== 403
      });
    } finally {
      setLoading(false);
    }
  }, [dateFilter, statusFilter, categoryFilter, sortBy, sortOrder, searchTerm, token, lastFetchTime]);

  useEffect(() => {
    fetchExpenses();
  }, [fetchExpenses]);

  const resetExpenseForm = () => {
    setNewExpense(emptyExpenseForm());
    setEditingExpenseId(null);
    setShowCreateForm(false);
  };

  const startEditingExpense = (expense) => {
    setError(null);
    setSuccessMessage('');
    setEditingExpenseId(expense.id);
    setNewExpense({
      title_ar: expense.title_ar || '',
      title_en: expense.title_en || '',
      description_ar: expense.description_ar || '',
      description_en: expense.description_en || '',
      amount: expense.amount ?? '',
      category: expense.expense_category || expense.category || '',
      expense_date: expense.expense_date ? String(expense.expense_date).slice(0, 10) : new Date().toISOString().split('T')[0],
      paid_to: expense.paid_to || '',
      receipt_image: null,
      notes: expense.notes || ''
    });
    setShowCreateForm(true);
    window.requestAnimationFrame(() => {
      document.querySelector('.create-expense-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleSaveExpense = async (e) => {
    e.preventDefault();

    if (!newExpense.title_ar?.trim() || !newExpense.amount || !newExpense.category || !newExpense.expense_date || !newExpense.paid_to?.trim()) {
      logger.debug('Validation failed:', {
        title_ar: newExpense.title_ar,
        amount: newExpense.amount,
        category: newExpense.category
      });
      setError({
        message_ar: 'يرجى استكمال الحقول المطلوبة: العنوان، المبلغ، الفئة، تاريخ الصرف، والمستفيد',
        retryable: false
      });
      return;
    }

    // Amount validation
    const amount = parseFloat(newExpense.amount);
    if (isNaN(amount) || amount <= 0) {
      setError({
        message_ar: 'يرجى إدخال مبلغ صحيح',
        retryable: false
      });
      return;
    }

    if (amount > 1000000) {
      setError({
        message_ar: 'المبلغ كبير جداً. يرجى التحقق من القيمة',
        retryable: false
      });
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMessage('');

    try {
      let requestBody;
      const headers = { 'Authorization': `Bearer ${token}` };

      if (editingExpenseId) {
        requestBody = JSON.stringify({
          title_ar: newExpense.title_ar.trim(),
          title_en: newExpense.title_en?.trim() || '',
          description_ar: newExpense.description_ar?.trim() || '',
          description_en: newExpense.description_en?.trim() || '',
          amount,
          expense_category: newExpense.category,
          expense_date: newExpense.expense_date,
          paid_to: newExpense.paid_to.trim(),
          notes: newExpense.notes?.trim() || ''
        });
        headers['Content-Type'] = 'application/json';
      } else {
        const formData = new FormData();
        Object.keys(newExpense).forEach(key => {
          if (newExpense[key] !== null && newExpense[key] !== '') {
            const fieldName = key === 'category' ? 'expense_category' : key;
            formData.append(fieldName, newExpense[key]);
          }
        });
        requestBody = formData;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s for file upload

      const response = await fetch(`${API_BASE_URL}/expenses${editingExpenseId ? `/${editingExpenseId}` : ''}`, {
        method: editingExpenseId ? 'PUT' : 'POST',
        headers,
        body: requestBody,
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      const data = await parseExpenseApiResponse(response);
      if (data.success) {
        if (!editingExpenseId) {
          const newExpenseData = {
            ...newExpense,
            ...data.data,
            category: data.data?.expense_category || newExpense.category,
            id: data.data?.id || Date.now(),
            created_at: data.data?.created_at || new Date().toISOString(),
            status: data.data?.status || 'pending',
            created_by_name: user?.name || 'المستخدم'
          };
          setCreatedExpense(newExpenseData);
          setShowVoucher(true);
        }

        setSuccessMessage(editingExpenseId ? 'تم تعديل المصروف بنجاح' : 'تم حفظ المصروف بنجاح');
        resetExpenseForm();
        fetchExpenses(true);
        onExpenseChange && onExpenseChange();
      } else {
        throw new Error(data.message_ar || 'خطأ في إنشاء المصروف');
      }
    } catch (error) {
      logger.error('Error saving expense:', { error });
      const errorMessage = getExpenseErrorMessage(error, editingExpenseId ? 'تعذر تعديل المصروف.' : 'تعذر حفظ المصروف.');

      setError({
        message_ar: errorMessage,
        originalError: error,
        retryable: error.status >= 500 || error.name === 'AbortError'
      });
    } finally {
      setLoading(false);
    }
  };

  const handleApproveExpense = async (expenseId) => {
    if (!expenseId) {
      setError({
        message_ar: 'معرف المصروف غير صحيح',
        retryable: false
      });
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      const response = await fetch(`${API_BASE_URL}/expenses/${expenseId}/approval`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ action: 'approve' }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      const data = await parseExpenseApiResponse(response);
      if (data.success) {
        fetchExpenses(true);
        onExpenseChange && onExpenseChange();
      } else {
        throw new Error(data.message_ar || 'خطأ في الموافقة على المصروف');
      }
    } catch (error) {
      logger.error('Error approving expense:', { error });

      let errorMessage = 'خطأ في الموافقة على المصروف';

      if (error.name === 'AbortError') {
        errorMessage = 'انتهت مهلة الاتصال. يرجى المحاولة مرة أخرى.';
      } else if (error.status === 409) {
        errorMessage = 'لا يمكن الموافقة على هذا المصروف في الوقت الحالي.';
      } else if (error.status === 404) {
        errorMessage = 'لم يتم العثور على المصروف. قد يكون محذوفاً.';
      } else if (error.message) {
        errorMessage = error.message;
      }

      setError({
        message_ar: errorMessage,
        originalError: error,
        retryable: error.status >= 500 || error.name === 'AbortError'
      });
    } finally {
      setLoading(false);
    }
  };

  const handleRejectExpense = async (expenseId, reason) => {
    if (!expenseId) {
      setError({
        message_ar: 'معرف المصروف غير صحيح',
        retryable: false
      });
      return;
    }

    if (!reason || reason.trim().length < 3) {
      setError({
        message_ar: 'يرجى إدخال سبب واضح للرفض',
        retryable: false
      });
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      const response = await fetch(`${API_BASE_URL}/expenses/${expenseId}/approval`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ action: 'reject', notes: reason.trim() }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      const data = await parseExpenseApiResponse(response);
      if (data.success) {
        fetchExpenses(true);
        onExpenseChange && onExpenseChange();
      } else {
        throw new Error(data.message_ar || 'خطأ في رفض المصروف');
      }
    } catch (error) {
      logger.error('Error rejecting expense:', { error });

      let errorMessage = 'خطأ في رفض المصروف';

      if (error.name === 'AbortError') {
        errorMessage = 'انتهت مهلة الاتصال. يرجى المحاولة مرة أخرى.';
      } else if (error.status === 409) {
        errorMessage = 'لا يمكن رفض هذا المصروف في الوقت الحالي.';
      } else if (error.status === 404) {
        errorMessage = 'لم يتم العثور على المصروف. قد يكون محذوفاً.';
      } else if (error.message) {
        errorMessage = error.message;
      }

      setError({
        message_ar: errorMessage,
        originalError: error,
        retryable: error.status >= 500 || error.name === 'AbortError'
      });
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'pending': return 'orange';
      case 'approved': return 'green';
      case 'rejected': return 'red';
      default: return 'gray';
    }
  };

  const getStatusText = (status) => {
    switch (status) {
      case 'pending': return 'في الانتظار';
      case 'approved': return 'موافق عليه';
      case 'rejected': return 'مرفوض';
      default: return 'غير محدد';
    }
  };

  const formatHijriDate = (dateString) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    return new Intl.DateTimeFormat('ar-SA-u-ca-islamic', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }).format(date);
  };

  const formatGregorianDate = (dateString) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toLocaleDateString('ar-SA-u-ca-gregory', { year: 'numeric', month: '2-digit', day: '2-digit' });
  };

  return (
    <div className="expense-management" dir="rtl">
      {/* Fund Balance Card - Shows current fund balance prominently */}
      <div className="fund-balance-section" style={{ marginBottom: '1.5rem' }}>
        <FundBalanceCard compact={false} />
      </div>

      {/* Header */}
      <div className="expense-header glass-morphism">
        <div className="header-actions">
          <h2>إدارة المصروفات</h2>
          {hasPermission('manage_finances') && (
            <button
              className="create-btn hover-lift ripple-effect"
              onClick={() => {
                if (showCreateForm) {
                  resetExpenseForm();
                } else {
                  setEditingExpenseId(null);
                  setNewExpense(emptyExpenseForm());
                  setError(null);
                  setSuccessMessage('');
                  setShowCreateForm(true);
                }
              }}
              disabled={loading}
            >
              <span className="btn-icon">➕</span>
              إضافة مصروف جديد
            </button>
          )}
          {!hasPermission('manage_finances') && hasPermission('view_finances') && (
            <div className="view-only-notice">
              <span className="notice-icon">👁️</span>
              عرض فقط - لا يمكنك إضافة أو تعديل المصروفات
            </div>
          )}
        </div>

        {/* Filters and Search */}
        <div className="filters-section">
          <div className="search-box">
            <input
              type="text"
              placeholder="البحث في المصروفات..."
              value={searchTerm}
              onChange={(e) => {
                e.stopPropagation();
                setSearchTerm(e.target.value);
              }}
              onFocus={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="search-input"
              autoComplete="off"
              disabled={loading}
            />
            <button className="search-btn" onClick={fetchExpenses} disabled={loading}>
              🔍
            </button>
          </div>

          <div className="filter-controls">
            <select
              value={statusFilter}
              onChange={(e) => {
                e.stopPropagation();
                setStatusFilter(e.target.value);
              }}
              onFocus={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="filter-select"
              disabled={loading}
            >
              <option value="all">جميع الحالات</option>
              <option value="pending">في الانتظار</option>
              <option value="approved">موافق عليه</option>
              <option value="rejected">مرفوض</option>
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => {
                e.stopPropagation();
                setCategoryFilter(e.target.value);
              }}
              onFocus={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="filter-select"
              disabled={loading}
            >
              <option value="all">جميع الفئات</option>
              {categories.map(category => (
                <option key={category.value} value={category.value}>
                  {category.label_ar}
                </option>
              ))}
            </select>

            <select
              value={`${sortBy}-${sortOrder}`}
              onChange={(e) => {
                e.stopPropagation();
                const [field, order] = e.target.value.split('-');
                setSortBy(field);
                setSortOrder(order);
              }}
              onFocus={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="filter-select"
              disabled={loading}
            >
              <option value="created_at-desc">الأحدث أولاً</option>
              <option value="created_at-asc">الأقدم أولاً</option>
              <option value="amount-desc">المبلغ (الأعلى)</option>
              <option value="amount-asc">المبلغ (الأقل)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Create / Edit Expense Form */}
      {showCreateForm && hasPermission('manage_finances') && (
        <div className="create-expense-form glass-morphism">
          <form onSubmit={handleSaveExpense}>
            <div className="form-header">
              <h3>{editingExpenseId ? 'تعديل المصروف' : 'إضافة مصروف جديد'}</h3>
              <button
                type="button"
                className="close-btn"
                onClick={resetExpenseForm}
                aria-label="إغلاق النموذج"
              >
                ✕
              </button>
            </div>

            <div className="form-grid">
              <div className="form-group">
                <label>العنوان (عربي) *</label>
                <input
                  type="text"
                  value={newExpense.title_ar}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    title_ar: e.target.value
                  }))}
                  required
                  className="form-input"
                  autoComplete="off"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #ccc',
                    borderRadius: '10px',
                    fontSize: '16px',
                    backgroundColor: 'white',
                    color: 'black',
                    boxSizing: 'border-box',
                    WebkitAppearance: 'none',
                    MozAppearance: 'none',
                    appearance: 'none'
                  }}
                />
              </div>

              <div className="form-group">
                <label>العنوان (إنجليزي)</label>
                <input
                  type="text"
                  value={newExpense.title_en}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    title_en: e.target.value
                  }))}
                  className="form-input"
                  autoComplete="off"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #ccc',
                    borderRadius: '10px',
                    fontSize: '16px',
                    backgroundColor: 'white',
                    color: 'black',
                    boxSizing: 'border-box',
                    WebkitAppearance: 'none',
                    MozAppearance: 'none',
                    appearance: 'none'
                  }}
                />
              </div>

              <div className="form-group">
                <label>المبلغ (ر.س) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1000000"
                  value={newExpense.amount}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    amount: e.target.value
                  }))}
                  required
                  className="form-input"
                  autoComplete="off"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: balanceExceeded ? '2px solid #ef4444' : '1px solid #ccc',
                    borderRadius: '10px',
                    fontSize: '16px',
                    backgroundColor: balanceExceeded ? '#fef2f2' : 'white',
                    color: 'black',
                    boxSizing: 'border-box',
                    WebkitAppearance: 'none',
                    MozAppearance: 'none',
                    appearance: 'none'
                  }}
                />
                {/* Balance Validation Warning */}
                {fundBalance && (
                  <div style={{ marginTop: '8px', fontSize: '13px' }}>
                    <span style={{ color: '#6b7280' }}>
                      الرصيد المتاح: {parseFloat(fundBalance.current_balance).toLocaleString('en-US')} ر.س
                    </span>
                    {balanceExceeded && (
                      <div style={{
                        color: '#ef4444',
                        backgroundColor: '#fef2f2',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        marginTop: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px'
                      }}>
                        <span>⚠️</span>
                        <span>رصيد الصندوق غير كافي! المبلغ يتجاوز الرصيد المتاح بـ {(parseFloat(newExpense.amount) - parseFloat(fundBalance.current_balance)).toLocaleString('en-US')} ر.س</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label>الفئة *</label>
                <select
                  value={newExpense.category}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    category: e.target.value
                  }))}
                  required
                  className="form-select"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #ccc',
                    borderRadius: '10px',
                    fontSize: '16px',
                    backgroundColor: 'white',
                    color: 'black',
                    boxSizing: 'border-box',
                    cursor: 'pointer'
                  }}
                >
                  <option value="">اختر الفئة</option>
                  {categories.map(category => (
                    <option key={category.value} value={category.value}>
                      {category.label_ar}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label>تاريخ الصرف *</label>
                <input
                  type="date"
                  value={newExpense.expense_date}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    expense_date: e.target.value
                  }))}
                  required
                  className="form-input"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #ccc',
                    borderRadius: '10px',
                    fontSize: '16px',
                    backgroundColor: 'white',
                    color: 'black',
                    boxSizing: 'border-box',
                    WebkitAppearance: 'none',
                    MozAppearance: 'none',
                    appearance: 'none'
                  }}
                />
              </div>

              <div className="form-group">
                <label>المستفيد / صرف إلى *</label>
                <input
                  type="text"
                  value={newExpense.paid_to}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    paid_to: e.target.value
                  }))}
                  required
                  className="form-input"
                  placeholder="اسم الشركة أو الجهة"
                  autoComplete="off"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #ccc',
                    borderRadius: '10px',
                    fontSize: '16px',
                    backgroundColor: 'white',
                    color: 'black',
                    boxSizing: 'border-box',
                    WebkitAppearance: 'none',
                    MozAppearance: 'none',
                    appearance: 'none'
                  }}
                />
              </div>

              <div className="form-group full-width">
                <label>الوصف (عربي)</label>
                <textarea
                  value={newExpense.description_ar}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    description_ar: e.target.value
                  }))}
                  className="form-textarea"
                  rows="3"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #ccc',
                    borderRadius: '10px',
                    fontSize: '16px',
                    backgroundColor: 'white',
                    color: 'black',
                    boxSizing: 'border-box',
                    resize: 'vertical'
                  }}
                />
              </div>

              <div className="form-group full-width">
                <label>الوصف (إنجليزي)</label>
                <textarea
                  value={newExpense.description_en}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    description_en: e.target.value
                  }))}
                  className="form-textarea"
                  rows="3"
                />
              </div>

              <div className="form-group">
                <label>صورة الإيصال</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    receipt_image: e.target.files[0]
                  }))}
                  className="form-file"
                />
              </div>

              <div className="form-group">
                <label>ملاحظات</label>
                <textarea
                  value={newExpense.notes}
                  onChange={(e) => setNewExpense(prev => ({
                    ...prev,
                    notes: e.target.value
                  }))}
                  className="form-textarea"
                  rows="2"
                />
              </div>
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="submit-btn hover-lift ripple-effect"
                disabled={loading || balanceExceeded}
              >
                <span className="btn-icon">💾</span>
                {editingExpenseId ? 'حفظ التعديلات' : 'حفظ المصروف'}
              </button>
              <button
                type="button"
                className="cancel-btn hover-lift"
                onClick={resetExpenseForm}
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {successMessage && (
        <div className="expense-success" role="status">
          <span aria-hidden="true">✓</span>
          <span>{successMessage}</span>
          <button type="button" onClick={() => setSuccessMessage('')} aria-label="إغلاق رسالة النجاح">✕</button>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <ErrorDisplay
          error={error}
          onRetry={error.retryable ? () => {
            setRetryCount(prev => prev + 1);
            fetchExpenses(true);
          } : null}
          onDismiss={() => setError(null)}
          title="تعذر إكمال العملية"
          showDetails={process.env.NODE_ENV === 'development'}
        />
      )}

      {/* Expenses List */}
      <div className="expenses-list">
        {loading && (
          <LoadingSpinner
            size="large"
            message={retryCount > 0 ? `إعادة المحاولة ${retryCount}... جاري تحميل المصروفات` : 'جاري تحميل المصروفات...'}
            overlay={true}
          />
        )}

        {!loading && expenses.length === 0 && (
          <div className="empty-state glass-morphism">
            <div className="empty-icon">📝</div>
            <h3>لا توجد مصروفات</h3>
            <p>لم يتم العثور على مصروفات تطابق المعايير المحددة</p>
          </div>
        )}

        {!loading && expenses.length > 0 && (
          <div className="expenses-grid">
            {expenses.map(expense => (
              <div
                key={expense.id}
                className="expense-card glass-morphism hover-lift"
              >
                <div className="expense-header">
                  <div className="expense-title">
                    {expense.expense_number && (
                      <div className="expense-number">
                        <span className="number-badge">{expense.expense_number}</span>
                      </div>
                    )}
                    <h4>{expense.title_ar}</h4>
                    {expense.title_en && (
                      <p className="title-en">{expense.title_en}</p>
                    )}
                  </div>
                  <div className={`expense-status status-${expense.status}`}>
                    <span className="status-indicator" style={{ color: getStatusColor(expense.status) }}>
                      ●
                    </span>
                    {getStatusText(expense.status)}
                  </div>
                </div>

                <div className="expense-details">
                  <div className="expense-amount">
                    <span className="amount-label">المبلغ:</span>
                    <span className="amount-value">
                      {parseFloat(expense.amount).toLocaleString('en-US')} ر.س
                    </span>
                  </div>

                  <div className="expense-category">
                    <span className="category-label">الفئة:</span>
                    <span className="category-value">
                      {categories.find(c => c.value === (expense.expense_category || expense.category))?.label_ar || expense.expense_category || expense.category}
                    </span>
                  </div>

                  <div className="expense-date">
                    <div className="hijri-date">
                      {formatHijriDate(expense.expense_date || expense.created_at)}
                    </div>
                    <div className="gregorian-date">
                      ({formatGregorianDate(expense.expense_date || expense.created_at)})
                    </div>
                  </div>

                  {expense.description_ar && (
                    <div className="expense-description">
                      <p>{expense.description_ar}</p>
                    </div>
                  )}

                  {expense.notes && (
                    <div className="expense-notes">
                      <span className="notes-label">ملاحظات:</span>
                      <p>{expense.notes}</p>
                    </div>
                  )}

                  {expense.receipt_image_url && (
                    <div className="expense-receipt">
                      <img
                        src={expense.receipt_image_url}
                        alt="إيصال المصروف"
                        className="receipt-image"
                      />
                    </div>
                  )}
                </div>

                <div className="expense-actions">
                  <button
                    className="voucher-btn hover-lift ripple-effect"
                    onClick={() => {
                      setSelectedExpense(expense);
                      setShowVoucher(true);
                    }}
                    title="عرض السند"
                  >
                    <span className="btn-icon">🧾</span>
                    عرض السند
                  </button>
                  {['pending', 'pending_info'].includes(expense.status) && hasPermission('manage_finances') && (
                    <>
                      <button
                        className="edit-btn hover-lift"
                        onClick={() => startEditingExpense(expense)}
                        disabled={loading}
                        title="تعديل المصروف"
                      >
                        <span className="btn-icon">✏️</span>
                        تعديل
                      </button>
                      <button
                        className="approve-btn hover-lift ripple-effect"
                        onClick={() => handleApproveExpense(expense.id)}
                        disabled={loading}
                        title="الموافقة على المصروف"
                      >
                        <span className="btn-icon">✅</span>
                        موافقة
                      </button>
                      <button
                        className="reject-btn hover-lift ripple-effect"
                        onClick={() => {
                          const reason = prompt('سبب الرفض (مطلوب):');
                          if (reason && reason.trim().length >= 3) {
                            handleRejectExpense(expense.id, reason);
                          } else if (reason) {
                            setError({
                              message_ar: 'يرجى إدخال سبب واضح للرفض (3 أحرف على الأقل)',
                              retryable: false
                            });
                          }
                        }}
                        disabled={loading}
                        title="رفض المصروف"
                      >
                        <span className="btn-icon">❌</span>
                        رفض
                      </button>
                    </>
                  )}
                </div>

                {expense.status === 'pending' && !hasPermission('manage_finances') && hasPermission('view_finances') && (
                  <div className="expense-status-notice">
                    <span className="status-icon">⏳</span>
                    في انتظار الموافقة من الإدارة المالية
                  </div>
                )}

                {expense.status === 'rejected' && expense.rejection_reason && (
                  <div className="rejection-reason">
                    <span className="reason-label">سبب الرفض:</span>
                    <p>{expense.rejection_reason}</p>
                  </div>
                )}

                <div className="expense-print-actions">
                  <button
                    className="voucher-btn hover-lift"
                    onClick={() => {
                      setSelectedExpense(expense);
                      setShowVoucher(true);
                    }}
                    title="عرض وطباعة السند"
                  >
                    <span className="btn-icon">🧾</span>
                    سند الصرف
                  </button>
                </div>

                <div className="expense-footer">
                  <span className="created-by">
                    تم إنشاؤه بواسطة: {expense.created_by_name || 'غير محدد'}
                  </span>
                  {expense.approved_by_name && (
                    <span className="approved-by">
                      تمت الموافقة بواسطة: {expense.approved_by_name}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Voucher Modal */}
      {showVoucher && (selectedExpense || createdExpense) && (
        <ExpenseVoucher
          expense={selectedExpense || createdExpense}
          onClose={() => {
            setShowVoucher(false);
            setSelectedExpense(null);
            setCreatedExpense(null);
          }}
        />
      )}
    </div>
  );
};


// Phase 4: Performance Optimization - Memoize to prevent unnecessary re-renders
export default React.memo(ExpenseManagement);
