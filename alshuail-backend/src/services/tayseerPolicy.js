// Monetary values are integer halalas.
export const defaultTayseerPolicy = Object.freeze({
  supportTotal: 3_000_000,
  supportTranches: 2,
  maximumPurchase: 1_000_000,
  requiredSubscriptions: 300_000,
  maximumMonths: 10,
  lowerFeeThreshold: 500_000,
  lowerFee: 50_000,
  upperFee: 70_000,
  defaultAfterMonths: 1,
});

export function assessTayseerSubscriptions(paidSubscriptions, policy = defaultTayseerPolicy) {
  if (!Number.isSafeInteger(paidSubscriptions) || paidSubscriptions < 0) {
    throw new RangeError('إجمالي الاشتراكات المسددة غير صالح');
  }

  const requiresException = paidSubscriptions < policy.requiredSubscriptions;
  return {
    requiresException,
    warning: requiresException
      ? 'إذا لم تكن قد سددت كامل اشتراكات الصندوق المطلوبة، فطلبك معرض للرفض.'
      : null,
  };
}

export function quoteTayseerPurchase(purchaseAmount, policy = defaultTayseerPolicy) {
  if (!Number.isSafeInteger(purchaseAmount) || purchaseAmount < 100 ||
      purchaseAmount > policy.maximumPurchase) {
    throw new RangeError('قيمة السلعة خارج الحدود المعتمدة');
  }

  const serviceFee = purchaseAmount <= policy.lowerFeeThreshold ? policy.lowerFee : policy.upperFee;
  return { purchaseAmount, serviceFee, total: purchaseAmount + serviceFee };
}

export function validateTayseerSchedule({
  contractDate, installments, total, maximumMonths = defaultTayseerPolicy.maximumMonths,
}) {
  const deadline = addCalendarMonths(contractDate, maximumMonths);
  if (!Array.isArray(installments) || installments.length < 1 || installments.length > maximumMonths) {
    throw new RangeError('عدد الأقساط خارج المدة المعتمدة');
  }

  let previousDueDate = '';
  let scheduledTotal = 0;
  for (const { dueDate, amount } of installments) {
    validateDate(dueDate);
    if (dueDate < contractDate || dueDate <= previousDueDate || dueDate > deadline) {
      throw new RangeError('تواريخ الأقساط خارج المدة المعتمدة أو غير مرتبة');
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new RangeError('قيمة القسط غير صالحة');
    }
    previousDueDate = dueDate;
    scheduledTotal += amount;
  }
  if (scheduledTotal !== total) {
    throw new RangeError('مجموع الأقساط يجب أن يطابق إجمالي الالتزام');
  }
}

export function tayseerRepaymentStatus(installments, today, policy = defaultTayseerPolicy) {
  validateDate(today);
  if (installments.length === 0) {
    throw new RangeError('جدول الأقساط مطلوب');
  }

  const unpaid = installments.filter(({ amount, paid }) => paid < amount);
  if (unpaid.length === 0) {
    return 'completed';
  }
  if (unpaid.some(({ dueDate }) => today > addCalendarMonths(dueDate, policy.defaultAfterMonths))) {
    return 'defaulted';
  }
  return unpaid.some(({ dueDate }) => today > dueDate) ? 'late' : 'repaying';
}

function addCalendarMonths(date, months) {
  const value = validateDate(date);
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + months);
  const lastDay = new Date(value);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  value.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return value.toISOString().slice(0, 10);
}

function validateDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new RangeError('تاريخ غير صالح');
  }
  const value = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date) {
    throw new RangeError('تاريخ غير صالح');
  }
  return value;
}
