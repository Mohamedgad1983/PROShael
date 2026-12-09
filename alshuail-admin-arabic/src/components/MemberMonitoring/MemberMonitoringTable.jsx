import { CheckCircleIcon,ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import React,{ memo,useCallback } from 'react';

const MemberMonitoringTable = memo(({
  members,
  loading,
  sortField,
  sortDirection,
  onSort,
  onViewMemberDetails,
  onContactMember
}) => {
  const handleSort = useCallback((field) => {
    onSort(field);
  }, [onSort]);

  const getStatusIcon = (status) => {
    if (status === 'compliant' || status === 'excellent') {
      return <CheckCircleIcon className="w-5 h-5 text-green-600" />;
    } else if (status === 'critical') {
      return <ExclamationTriangleIcon className="w-5 h-5 text-red-600" />;
    }
    return <ExclamationTriangleIcon className="w-5 h-5 text-yellow-600" />;
  };

  const formatAmount = (amount) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'SAR'
    }).format(amount || 0);
  };

  if (loading) {
    return (
      <div className="mon-loading-container">
        <div className="mon-loading-spinner"></div>
        <p>جاري تحميل البيانات...</p>
      </div>
    );
  }

  if (!members || members.length === 0) {
    return (
      <div className="mon-empty-state">
        <p>لا توجد بيانات للعرض</p>
      </div>
    );
  }

  return (
    <div className="mon-table-container">
      <table className="mon-monitoring-table" aria-label="أرصدة الأعضاء والالتزام المالي">
        <thead>
          <tr>
            <th onClick={() => handleSort('memberId')}>
              رقم العضوية
              {sortField === 'memberId' && (
                <span className={`mon-sort-arrow ${sortDirection}`}>
                  {sortDirection === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </th>
            <th onClick={() => handleSort('fullName')}>
              اسم العضو
              {sortField === 'fullName' && (
                <span className={`mon-sort-arrow ${sortDirection}`}>
                  {sortDirection === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </th>
            <th onClick={() => handleSort('phone')}>
              رقم الجوال
              {sortField === 'phone' && (
                <span className={`mon-sort-arrow ${sortDirection}`}>
                  {sortDirection === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </th>
            <th onClick={() => handleSort('tribalSection')}>
              الشعبة
              {sortField === 'tribalSection' && (
                <span className={`mon-sort-arrow ${sortDirection}`}>
                  {sortDirection === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </th>
            <th onClick={() => handleSort('currentBalance')}>
              الرصيد الحالي
              {sortField === 'currentBalance' && (
                <span className={`mon-sort-arrow ${sortDirection}`}>
                  {sortDirection === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </th>
            <th onClick={() => handleSort('requiredPayment')}>
              المطلوب
              {sortField === 'requiredPayment' && (
                <span className={`mon-sort-arrow ${sortDirection}`}>
                  {sortDirection === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </th>
            <th onClick={() => handleSort('lastPaymentDate')}>
              آخر دفعة
              {sortField === 'lastPaymentDate' && (
                <span className={`mon-sort-arrow ${sortDirection}`}>
                  {sortDirection === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </th>
            <th>الحالة</th>
            <th>الإجراءات</th>
          </tr>
        </thead>
        <tbody>
          {members.map((member) => (
            <tr key={member.id} className={`mon-member-row ${member.statusClass}`}>
              <td>{member.memberId}</td>
              <td className="mon-member-name">{member.fullName}</td>
              <td dir="ltr">{member.phone || "—"}</td>
              <td>{member.tribalSection}</td>
              <td className={`mon-balance ${member.currentBalance < 0 ? 'negative' : 'positive'}`}>
                {formatAmount(member.currentBalance)}
              </td>
              <td className={`mon-required-payment ${member.requiredPayment > 0 ? "is-due" : "is-clear"}`} style={{ color: member.requiredPayment > 0 ? '#dc2626' : '#16a34a', fontWeight: '600' }}>
                {formatAmount(member.requiredPayment)}
              </td>
              <td>{member.lastPaymentDate || 'لا توجد'}</td>
              <td><div className="mon-status-cell">
                {getStatusIcon(member.status)}
                <span className={`mon-status-badge ${member.status}`}>
                  {member.statusText}
                </span></div>
              </td>
              <td><div className="mon-actions-cell">
                <button
                  className="mon-action-button mon-view"
                  onClick={() => onViewMemberDetails(member)}
                  title="عرض التفاصيل"
                >
                  عرض
                </button>
                <button
                  className="mon-action-button mon-contact"
                  onClick={() => onContactMember(member)}
                  title="التواصل"
                >
                  تواصل
                </button></div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

MemberMonitoringTable.displayName = 'MemberMonitoringTable';

export default MemberMonitoringTable;