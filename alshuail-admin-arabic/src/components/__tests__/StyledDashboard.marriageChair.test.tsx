/* eslint-disable testing-library/no-node-access, testing-library/no-container */
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { useDashboardData } from '../../hooks/useApi';
import StyledDashboard from '../StyledDashboard';

jest.mock('../../hooks/useApi', () => ({
  useDashboardData: jest.fn(() => ({ data: null, loading: false, error: null })),
}));

// Section bodies are irrelevant here; stub them so only the shell renders.
function mockStub(name: string) {
  const ReactLib = jest.requireActual('react');
  return { __esModule: true, default: () => ReactLib.createElement('div', { 'data-testid': `section-${name}` }) };
}
// CRA's Jest does not resolve package "exports"; point react-router-dom's
// internal 'react-router/dom' import at the CommonJS build.
jest.mock('react-router/dom', () => jest.requireActual('react-router/dist/development/dom-export.js'), { virtual: true });
jest.mock('../Payments/PaymentsTracking.jsx', () => mockStub('payments'));
jest.mock('../Payments', () => ({ __esModule: true, BankTransferRequests: () => null }));
jest.mock('../PaymentApprovals/PaymentApprovalQueue', () => mockStub('payment-approvals'));
jest.mock('../Diyas/HijriDiyasManagement', () => mockStub('diyas'));
jest.mock('../Notifications', () => ({ __esModule: true, NotificationsCenter: () => null }));
jest.mock('../Reports/FinancialReportsSimple', () => mockStub('reports'));
jest.mock('../Members/TwoSectionMembers.jsx', () => mockStub('members'));
jest.mock('../Settings/SettingsPage', () => mockStub('settings'));
jest.mock('../MemberStatement/MemberStatementSearch.jsx', () => mockStub('statement'));
jest.mock('../MemberMonitoring/EnhancedMonitoringDashboard.jsx', () => mockStub('monitoring'));
jest.mock('../Documents/DocumentManager.jsx', () => mockStub('documents'));
jest.mock('../../pages/admin/FamilyTreeManagement', () => mockStub('family-tree'));
jest.mock('../../pages/admin/FullFamilyTree', () => mockStub('full-tree'));
jest.mock('../../pages/admin/NewsManagement', () => mockStub('news'));
jest.mock('../../pages/admin/InitiativesManagement', () => mockStub('initiatives'));
jest.mock('../../pages/admin/LoanRequestsList', () => mockStub('loan-requests'));
jest.mock('../../pages/admin/TayseerIntake', () => mockStub('tayseer'));
jest.mock('../../pages/admin/MarriageSupportList', () => mockStub('marriage-support'));
jest.mock('../../pages/admin/InitiativeRequests', () => mockStub('requests'));
jest.mock('../../pages/admin/SubscriptionDashboard', () => mockStub('subscriptions'));
jest.mock('../Reports/ExpenseManagement.jsx', () => mockStub('expenses'));
jest.mock('../Members/MemberDocuments', () => mockStub('member-documents'));
jest.mock('../Dashboard/OverviewStats', () => mockStub('overview-stats'));
jest.mock('../Dashboard/OverviewCharts', () => mockStub('overview-charts'));
jest.mock('../Dashboard/RecentActivities', () => mockStub('recent-activities'));

const mockedUseDashboardData = useDashboardData as jest.Mock;

const renderAs = (role: string, path: string) => {
  localStorage.setItem('token', 'test-token');
  localStorage.setItem('user', JSON.stringify({ id: 'test-user', role }));
  window.history.pushState({}, '', path);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <StyledDashboard onLogout={() => {}} />
    </MemoryRouter>
  );
};

const navLabels = (container: HTMLElement) =>
  Array.from(new Set(
    Array.from(container.querySelectorAll('button.admin-nav-item')).map((b) => b.getAttribute('aria-label'))
  ));

beforeEach(() => {
  mockedUseDashboardData.mockImplementation(() => ({ data: null, loading: false, error: null }));
});

afterEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
});

describe('StyledDashboard for the marriage committee chair', () => {
  test('shows only marriage support and requests, and never loads dashboard stats', () => {
    const { container } = renderAs('marriage_committee_chair', '/admin/marriage-support');

    expect(navLabels(container)).toEqual(['💍 دعم الزواج', '📥 الطلبات']);
    expect(screen.queryByText('إدارية')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('section-marriage-support').length).toBeGreaterThan(0);
    expect(mockedUseDashboardData).toHaveBeenCalled();
    for (const [options] of mockedUseDashboardData.mock.calls) {
      expect(options).toEqual({ enabled: false });
    }
  });

  test('opens the marriage-support section even when the URL names another section', () => {
    renderAs('marriage_committee_chair', '/admin/members');
    expect(screen.queryByTestId('section-members')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('section-marriage-support').length).toBeGreaterThan(0);
  });

  test('the executive director sees the requests section only', () => {
    const { container } = renderAs('executive_director', '/admin/dashboard');
    expect(navLabels(container)).toEqual(['📥 الطلبات']);
    expect(screen.getAllByTestId('section-requests').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('section-marriage-support')).not.toBeInTheDocument();
  });

  test('a super admin keeps the full sidebar and loads stats', () => {
    jest.useFakeTimers();
    const { container } = renderAs('super_admin', '/admin/dashboard');
    const labels = navLabels(container);
    expect(labels.length).toBeGreaterThan(5);
    expect(labels).toContain('💍 دعم الزواج');
    expect(labels).toContain('الأعضاء');
    expect(mockedUseDashboardData).toHaveBeenCalledWith({ enabled: true });

    fireEvent.click(container.querySelector('button.admin-nav-item[aria-label="الأعضاء"]') as HTMLElement);
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(screen.getAllByTestId('section-members').length).toBeGreaterThan(0);
    jest.useRealTimers();
  });
});
