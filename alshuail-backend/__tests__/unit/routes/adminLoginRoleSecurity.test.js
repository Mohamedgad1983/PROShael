import { beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import bcrypt from 'bcrypt';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const mockQuery = jest.fn();
const mockSetAuthCookie = jest.fn();
const jwtSecret = 'test-secret-key-for-admin-role-regression';

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    auth: jest.fn()
  }
}));

jest.unstable_mockModule('../../../src/middleware/cookie-auth.js', () => ({
  setAuthCookie: mockSetAuthCookie,
  clearAuthCookie: jest.fn()
}));

jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: {
    jwt: {
      secret: jwtSecret,
      adminTtl: '7d',
      memberTtl: '30d'
    },
    testing: {
      allowTestMemberLogins: false,
      testMemberPassword: ''
    }
  }
}));

const [{ default: authRoutes }, { authenticate, requireSuperAdmin }] = await Promise.all([
  import('../../../src/routes/auth.js'),
  import('../../../src/middleware/auth.js')
]);

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.get('/super-admin-only', authenticate, requireSuperAdmin, (req, res) => {
  res.json({ success: true, role: req.user.role });
});

let passwordHash;

beforeAll(async () => {
  passwordHash = await bcrypt.hash('correct-password', 4);
});

const member = {
  id: 'member-role-test',
  email: null,
  phone: '0501234567',
  password_hash: null,
  is_active: true,
  role: 'member',
  full_name: 'Member Role Test',
  suspended_at: null,
  reactivated_at: null,
  suspension_reason: null
};

const configureTrustedRole = (role) => {
  const authenticatedUser = {
    ...member,
    role,
    password_hash: passwordHash
  };

  mockQuery.mockImplementation(async (sql) => {
    const statement = String(sql);
    if (statement.includes('FROM users WHERE phone')) {
      return { rows: [] };
    }
    if (statement.includes('FROM members WHERE phone')) {
      return { rows: [authenticatedUser] };
    }
    if (statement.includes('SELECT role FROM users WHERE id')) {
      return { rows: [] };
    }
    if (statement.includes('SELECT role FROM members WHERE id')) {
      return { rows: [{ role }] };
    }
    if (statement.includes('SELECT * FROM members WHERE id')) {
      return { rows: [authenticatedUser] };
    }
    throw new Error(`Unexpected test query: ${statement}`);
  });
};

describe('admin login role authorization', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockSetAuthCookie.mockReset();
  });

  test('a member cannot mint a super-admin session with a client-supplied role', async () => {
    configureTrustedRole('member');

    const loginResponse = await request(app)
      .post('/api/auth/login')
      .send({
        phone: member.phone,
        password: 'correct-password',
        role: 'super_admin'
      });

    expect(loginResponse.status).toBe(200);
    expect(loginResponse.body.success).toBe(true);
    const decoded = jwt.verify(loginResponse.body.token, jwtSecret);
    expect(decoded.role).toBe('member');
    expect(decoded.permissions).not.toHaveProperty('all_access');

    const authorizationResponse = await request(app)
      .get('/super-admin-only')
      .set('Authorization', `Bearer ${loginResponse.body.token}`);

    expect(authorizationResponse.status).toBe(403);
    expect(authorizationResponse.body.success).toBe(false);
  });

  test('the server-side role wins when the client requests a lower role', async () => {
    configureTrustedRole('admin');

    const response = await request(app)
      .post('/api/auth/login')
      .send({
        phone: member.phone,
        password: 'correct-password',
        role: 'member'
      });

    expect(response.status).toBe(200);
    const decoded = jwt.verify(response.body.token, jwtSecret);
    expect(decoded.role).toBe('admin');
    expect(response.body.user.role).toBe('admin');
  });
});
