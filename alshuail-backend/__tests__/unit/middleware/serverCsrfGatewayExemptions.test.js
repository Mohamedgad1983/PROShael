import { afterAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const originalUploadDir = process.env.UPLOAD_DIR;
const uploadStaticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'proshael-upload-guard-'));
const protectedDocumentPath = path.join(
  uploadStaticDir,
  'member-documents',
  'member-123',
  'national_id',
  'id-copy.pdf'
);
const avatarPath = path.join(
  uploadStaticDir,
  'member-documents',
  'user-123',
  'avatars',
  'avatar.png'
);
const memberPhotoPath = path.join(
  uploadStaticDir,
  'member-documents',
  'member-123',
  'member-photos',
  'photo.webp'
);

await Promise.all([
  fs.mkdir(path.dirname(protectedDocumentPath), { recursive: true }),
  fs.mkdir(path.dirname(avatarPath), { recursive: true }),
  fs.mkdir(path.dirname(memberPhotoPath), { recursive: true }),
]);
await Promise.all([
  fs.writeFile(protectedDocumentPath, 'private identity document'),
  fs.writeFile(avatarPath, 'existing avatar image'),
  fs.writeFile(memberPhotoPath, 'existing member photo'),
]);
process.env.UPLOAD_DIR = uploadStaticDir;

const mockValidateCSRFToken = jest.fn((req, res) => res.status(419).json({
  success: false,
  code: 'TEST_CSRF_VALIDATION_REACHED',
  original_url: req.originalUrl,
  mounted_path: req.path,
}));

const mockGenerateCSRFToken = jest.fn((req, res, next) => next());

jest.unstable_mockModule('../../../src/middleware/csrf.js', () => ({
  csrfOptions: {},
  csrfProtection: jest.fn((req, res, next) => next()),
  generateCSRFToken: mockGenerateCSRFToken,
  validateCSRFToken: mockValidateCSRFToken,
}));

// Importing the full application loads reporting/import helpers that otherwise
// bridge ExcelJS' CommonJS bundle to uuid's ESM-only distribution. They are not
// part of this middleware test, so keep those heavy adapters inert here.
jest.unstable_mockModule('exceljs', () => ({
  default: class MockWorkbook {},
}));

jest.unstable_mockModule('uuid', () => ({
  v4: jest.fn(() => '00000000-0000-4000-8000-000000000000'),
}));

const { app } = await import('../../../server.js');

afterAll(async () => {
  if (originalUploadDir === undefined) {
    delete process.env.UPLOAD_DIR;
  } else {
    process.env.UPLOAD_DIR = originalUploadDir;
  }
  await fs.rm(uploadStaticDir, { recursive: true, force: true });
});

describe('server CSRF bearer and gateway exemptions at the /api mount', () => {
  beforeEach(() => {
    mockValidateCSRFToken.mockClear();
  });

  test('uses originalUrl to exempt the bearer-auth financing gateway session POST', async () => {
    const response = await request(app)
      .post('/api/financing/plans/plan-123/gateway-session')
      .set('Authorization', 'Bearer syntactically-valid-test-token')
      .send({ scope: 'next_installment' });

    expect(response.status).not.toBe(419);
    expect(response.body.code).not.toBe('TEST_CSRF_VALIDATION_REACHED');
    expect(mockValidateCSRFToken).not.toHaveBeenCalled();
  });

  test.each([
    ['post', '/api/payments/gateway/session/payment-123/submission-started'],
    ['post', '/api/payments/gateway/session/payment-123/verify'],
    ['delete', '/api/payments/gateway/session/payment-123'],
    ['post', '/api/payments/gateway/moyasar/webhook'],
  ])('exempts canonical gateway route %s %s', async (method, path) => {
    const pendingRequest = request(app)[method](path);
    if (!path.endsWith('/webhook')) {
      pendingRequest.set('Authorization', 'Bearer syntactically-valid-test-token');
    }
    const response = await pendingRequest.send({});

    expect(response.status).not.toBe(419);
    expect(response.body.code).not.toBe('TEST_CSRF_VALIDATION_REACHED');
    expect(mockValidateCSRFToken).not.toHaveBeenCalled();
  });

  test.each([
    ['post', '/api/financing/plans/plan-123/gateway-session'],
    ['post', '/api/payments/gateway/session/payment-123/submission-started'],
    ['post', '/api/payments/gateway/session/payment-123/verify'],
    ['delete', '/api/payments/gateway/session/payment-123'],
  ])('requires a Bearer credential before exempting %s %s', async (method, path) => {
    const response = await request(app)[method](path).send({});

    expect(response.status).toBe(419);
    expect(response.body).toEqual(expect.objectContaining({
      code: 'TEST_CSRF_VALIDATION_REACHED',
      original_url: path,
    }));
    expect(mockValidateCSRFToken).toHaveBeenCalledTimes(1);
  });

  test('does not exempt an unrelated state-changing POST', async () => {
    const response = await request(app)
      .post('/api/members')
      .send({ full_name_ar: 'اختبار' });

    expect(response.status).toBe(419);
    expect(response.body).toEqual({
      success: false,
      code: 'TEST_CSRF_VALIDATION_REACHED',
      original_url: '/api/members',
      mounted_path: '/members',
    });
    expect(mockValidateCSRFToken).toHaveBeenCalledTimes(1);
    expect(mockValidateCSRFToken.mock.calls[0][0]).toEqual(expect.objectContaining({
      originalUrl: '/api/members',
      path: '/members',
    }));
  });

  test('exempts an explicit Bearer-authenticated admin mutation', async () => {
    const response = await request(app)
      .post('/api/members')
      .set('Authorization', 'Bearer syntactically-valid-test-token')
      .send({ full_name_ar: 'اختبار' });

    expect(response.status).not.toBe(419);
    expect(response.body.code).not.toBe('TEST_CSRF_VALIDATION_REACHED');
    expect(mockValidateCSRFToken).not.toHaveBeenCalled();
  });
});

describe('protected document static aliases', () => {
  test.each([
    '/uploads/member-documents/member/id-copy.pdf',
    '/api/uploads/member-documents/member/id-copy.pdf',
  ])('never serves member documents directly from %s', async (path) => {
    const response = await request(app).get(path);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ success: false, error: 'Not found' });
  });

  test.each([
    '/uploads/%6Dember-documents/member-123/national_id/id-copy.pdf',
    '/api/uploads/%6Dember-documents/member-123/national_id/id-copy.pdf',
    '/uploads/member-documents%2Fmember-123%2Fnational_id%2Fid-copy.pdf',
    '/uploads/news/..%2Fmember-documents%2Fmember-123%2Fnational_id%2Fid-copy.pdf',
    '/uploads/%256Dember-documents/member-123/national_id/id-copy.pdf',
  ])('rejects encoded or traversing protected-document path %s', async (requestPath) => {
    const response = await request(app).get(requestPath);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ success: false, error: 'Not found' });
    expect(response.text).not.toContain('private identity document');
  });

  test('fails closed on malformed URL encoding', async () => {
    const response = await request(app)
      .get('/uploads/%E0%A4%A/member-documents/member-123/national_id/id-copy.pdf');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ success: false, error: 'Not found' });
  });

  test.each([
    ['/uploads/member-documents/user-123/avatars/avatar.png', 'existing avatar image'],
    ['/uploads/member-documents/member-123/member-photos/photo.webp', 'existing member photo'],
  ])('continues serving the existing public member image %s', async (requestPath, contents) => {
    const response = await request(app).get(requestPath);

    expect(response.status).toBe(200);
    expect(Buffer.from(response.body).toString('utf8')).toBe(contents);
  });
});
