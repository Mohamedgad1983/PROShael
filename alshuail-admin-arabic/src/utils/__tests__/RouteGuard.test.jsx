import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AdminRoute, NotForMarriageCommitteeChair } from '../RouteGuard';

// CRA's Jest does not resolve package "exports"; point react-router-dom's
// internal 'react-router/dom' import at the CommonJS build.
jest.mock('react-router/dom', () => jest.requireActual('react-router/dist/development/dom-export.js'), { virtual: true });

const Probe = () => {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <span data-testid="path">{location.pathname}</span>
      <button onClick={() => navigate('/admin/members')}>members</button>
      <button onClick={() => navigate('/admin/dashboard')}>dashboard</button>
      <button onClick={() => navigate('/admin/marriage-support/request-1')}>detail</button>
    </div>
  );
};

const renderAt = (initialPath) => render(
  <MemoryRouter initialEntries={[initialPath]}>
    <Routes>
      <Route path="/admin/tayseer" element={<NotForMarriageCommitteeChair><Probe /></NotForMarriageCommitteeChair>} />
      <Route path="/admin/*" element={<AdminRoute><Probe /></AdminRoute>} />
      <Route path="/mobile/dashboard" element={<span data-testid="path">/mobile/dashboard</span>} />
      <Route path="/login" element={<span data-testid="path">/login</span>} />
    </Routes>
  </MemoryRouter>
);

const loginAs = (role) => {
  localStorage.setItem('token', 'test-token');
  localStorage.setItem('user', JSON.stringify({ id: 'test-user', role }));
};

afterEach(() => localStorage.clear());

describe('AdminRoute for the marriage committee chair', () => {
  test('redirects any other admin path to marriage support on first render', () => {
    loginAs('marriage_committee_chair');
    renderAt('/admin/members');
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/marriage-support');
  });

  test('re-checks on every in-app navigation', () => {
    loginAs('marriage_committee_chair');
    renderAt('/admin/marriage-support');
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/marriage-support$/);

    fireEvent.click(screen.getByText('members'));
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/marriage-support$/);

    fireEvent.click(screen.getByText('dashboard'));
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/admin\/marriage-support$/);
  });

  test('keeps marriage-support detail paths reachable', () => {
    loginAs('marriage_committee_chair');
    renderAt('/admin/marriage-support');
    fireEvent.click(screen.getByText('detail'));
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/marriage-support/request-1');
  });

  test('does not restrict a super admin', () => {
    loginAs('super_admin');
    renderAt('/admin/marriage-support');
    fireEvent.click(screen.getByText('members'));
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/members');
  });

  test('sends members to the mobile dashboard and anonymous users to login', () => {
    loginAs('member');
    const { unmount } = renderAt('/admin/members');
    expect(screen.getByTestId('path')).toHaveTextContent('/mobile/dashboard');
    unmount();
    localStorage.clear();
    renderAt('/admin/members');
    expect(screen.getByTestId('path')).toHaveTextContent('/login');
  });
});

describe('NotForMarriageCommitteeChair', () => {
  test('redirects the chair away from tayseer', () => {
    loginAs('marriage_committee_chair');
    renderAt('/admin/tayseer');
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/marriage-support');
  });

  test('lets other signed-in staff through', () => {
    loginAs('financial_manager');
    renderAt('/admin/tayseer');
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/tayseer');
  });
});

describe('requests area for restricted staff roles', () => {
  test('the executive director is kept inside /admin/requests', () => {
    loginAs('executive_director');
    renderAt('/admin/dashboard');
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/requests');
  });

  test('the executive director cannot open marriage support or tayseer', () => {
    loginAs('executive_director');
    renderAt('/admin/marriage-support');
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/requests');
  });

  test('the chair may open the requests page as well as marriage support', () => {
    loginAs('marriage_committee_chair');
    renderAt('/admin/requests');
    expect(screen.getByTestId('path')).toHaveTextContent('/admin/requests');
  });
});
