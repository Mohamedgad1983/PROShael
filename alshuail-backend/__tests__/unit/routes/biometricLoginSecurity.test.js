import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const mockQuery = jest.fn();
const mockSetAuthCookie = jest.fn();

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
      secret: 'test-secret-key-for-biometric-login',
      adminTtl: '7d',
      memberTtl: '30d'
    },
    testing: {
      allowTestMemberLogins: false,
      testMemberPassword: ''
    }
  }
}));

process.env.JWT_SECRET = 'test-secret-key-for-biometric-login';

const { default: authRoutes } = await import('../../../src/routes/auth.js');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);

const activeMember = {
  id: 'member-123',
  membership_number: 'SH-123',
  full_name_ar: 'عضو اختبار',
  full_name_en: 'Test Member',
  phone: '96550000000',
  role: 'member',
  current_balance: 10,
  membership_status: 'active',
  is_active: true,
  has_face_id: true,
  face_id_token: 'trusted-device-secret'
};

describe('legacy biometric login security', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockSetAuthCookie.mockReset();
  });

  test('rejects a member number without biometric proof and issues no session', async () => {
    mockQuery.mockResolvedValue({ rows: [activeMember] });

    const response = await request(app)
      .post('/api/auth/biometric-login')
      .send({ member_id: activeMember.id });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.token).toBeUndefined();
    expect(mockSetAuthCookie).not.toHaveBeenCalled();
  });

  test('rejects a biometric secret that does not match the stored member secret', async () => {
    mockQuery.mockImplementation(async (sql) => ({
      rows: String(sql).includes('face_id_token') ? [activeMember] : []
    }));

    const response = await request(app)
      .post('/api/auth/biometric-login')
      .send({
        member_id: activeMember.id,
        faceIdToken: 'wrong-device-secret'
      });

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
    expect(response.body.token).toBeUndefined();
    expect(mockSetAuthCookie).not.toHaveBeenCalled();
  });

  test('issues a session only after the stored biometric secret is verified', async () => {
    mockQuery.mockImplementation(async (sql) => ({
      rows: String(sql).includes('face_id_token') ? [activeMember] : []
    }));

    const response = await request(app)
      .post('/api/auth/biometric-login')
      .send({
        member_id: activeMember.id,
        faceIdToken: activeMember.face_id_token
      });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.member.id).toBe(activeMember.id);
    expect(mockSetAuthCookie).not.toHaveBeenCalled();
  });
});
