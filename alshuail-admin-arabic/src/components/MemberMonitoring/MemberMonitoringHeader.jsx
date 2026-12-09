import { BellIcon,ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import React,{ memo } from 'react';

const MemberMonitoringHeader = memo(({ statistics, issueCount, onShowNotifications }) => {
  return (
    <div className="mon-monitoring-header">
      <div className="mon-heading"><h1 className="mon-monitoring-title">مراقبة الأعضاء</h1><p>متابعة الأرصدة والالتزام المالي لجميع الأعضاء</p></div>

      <div className="mon-header-stats">
        <div className="mon-stat-card">
          <div className="mon-stat-label">إجمالي الأعضاء</div>
          <div className="mon-stat-value">{statistics?.totalMembers || 0}</div>
        </div>

        <div className="mon-stat-card">
          <div className="mon-stat-label">الأعضاء النشطون</div>
          <div className="mon-stat-value">{statistics?.activeMembers || 0}</div>
        </div>

        <div className="mon-stat-card mon-warning">
          <div className="mon-stat-label">
            <ExclamationTriangleIcon className="w-5 h-5" />
            مخالفات مالية
          </div>
          <div className="mon-stat-value">{issueCount}</div>
        </div>

        <button
          className="mon-notification-button"
          onClick={onShowNotifications}
          aria-label="عرض الإشعارات"
        >
          <BellIcon className="w-6 h-6" />
          {issueCount > 0 && (
            <span className="mon-notification-badge">{issueCount}</span>
          )}
        </button>
      </div>
    </div>
  );
});

MemberMonitoringHeader.displayName = 'MemberMonitoringHeader';

export default MemberMonitoringHeader;