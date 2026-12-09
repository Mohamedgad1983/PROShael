import React from 'react';
import MemberMonitoringDashboard from './MemberMonitoringDashboard';

/**
 * Enhanced Monitoring Dashboard Component
 * Uses the authenticated React dashboard directly. The old standalone iframe
 * accepted bearer tokens via postMessage and has been removed.
 */
const EnhancedMonitoringDashboard = () => {
  return <MemberMonitoringDashboard />;
};

export default EnhancedMonitoringDashboard;
