import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockLogError = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: mockLogError },
}));

const {
  APP_STORE_URL,
  PUBLIC_SHARE_ORIGIN,
  default: router,
} = await import('../../../src/routes/publicInitiativeShare.js');

const app = express();
app.use('/i', router);

describe('public initiative share page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders a safe Arabic RTL landing page for a public initiative', async () => {
    mockQuery.mockResolvedValue({
      rows: [{
        id: 'c8add63b-87bd-413a-b82a-d3d88256e5a4',
        initiative_name: 'مبادرة فرجت <script>alert(1)</script>',
        initiative_description: 'لرفع إيقاف الخدمات',
        status: 'active',
        target_amount: '100000.00',
        collected_amount: '250.00',
      }],
    });

    const response = await request(app).get('/i/frjt');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.headers['content-language']).toBe('ar');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.text).toContain('<html lang="ar" dir="rtl">');
    expect(response.text).toContain('مبادرة فرجت &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(response.text).not.toContain('<script>alert(1)</script>');
    expect(response.text).toContain(APP_STORE_URL);
    expect(response.text).toContain(`${PUBLIC_SHARE_ORIGIN}/i/frjt`);
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('is_public = true'), ['frjt']);
  });

  test('returns a non-cacheable Arabic page when the slug is unknown', async () => {
    mockQuery.mockResolvedValue({ rows: [] });

    const response = await request(app).get('/i/missing');

    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).toContain('المبادرة غير متاحة');
  });

  test('rejects malformed slugs before database access', async () => {
    const response = await request(app).get('/i/NOT_VALID!');

    expect(response.status).toBe(404);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('fails closed without exposing database errors', async () => {
    mockQuery.mockRejectedValue(new Error('sensitive database detail'));

    const response = await request(app).get('/i/frjt');

    expect(response.status).toBe(503);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).not.toContain('sensitive database detail');
    expect(mockLogError).toHaveBeenCalled();
  });
});
