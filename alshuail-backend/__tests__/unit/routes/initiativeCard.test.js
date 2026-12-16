import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: jest.fn(), getClient: jest.fn() }));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({ log: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const { createInitiativeCardRouter } = await import('../../../src/routes/initiativeCard.js');
const {
  buildInitiativeCardUrl, signInitiativeCard, verifyInitiativeCardFile, renderInitiativeCard, formatCardAmount, CARD_WIDTH, CARD_HEIGHT,
} = await import('../../../src/services/initiativeCardImage.js');

const INITIATIVE = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const pathFor = (id) => new URL(buildInitiativeCardUrl(id)).pathname;

describe('formatCardAmount', () => {
  test('uses English digits with thousands separators', () => {
    expect(formatCardAmount(12500)).toBe('12,500');
    expect(formatCardAmount('3000.50')).toBe('3,000.5');
    expect(formatCardAmount(0)).toBe('0');
  });
  test('shows a dash for a missing amount', () => {
    expect(formatCardAmount('abc')).toBe('—');
  });
});

describe('signature helpers', () => {
  test('url shape and verification', () => {
    const url = buildInitiativeCardUrl(INITIATIVE);
    expect(url).toMatch(/^https:\/\/api\.alshailfund\.com\/i\/card\/3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b\.[0-9a-f]{24}\.png$/);
    const file = url.split('/').pop();
    expect(verifyInitiativeCardFile(file)).toBe(INITIATIVE);
    expect(signInitiativeCard(INITIATIVE, 'another-secret')).not.toBe(signInitiativeCard(INITIATIVE));
    expect(verifyInitiativeCardFile(file, 'another-secret')).toBeNull();
    expect(buildInitiativeCardUrl('not-a-uuid')).toBeNull();
    expect(buildInitiativeCardUrl(INITIATIVE, '')).toBeNull();
  });
});

describe('GET /i/card/:file', () => {
  let queryFn;
  let render;
  let app;
  beforeEach(() => {
    queryFn = jest.fn().mockResolvedValue({ rows: [{ id: INITIATIVE, initiative_name: 'مبادرة', collected_amount: '2350.00' }] });
    render = jest.fn().mockResolvedValue(PNG);
    app = express();
    app.use('/i/card', createInitiativeCardRouter({ queryFn, render }));
  });

  test('valid signature renders a cached PNG with public headers', async () => {
    const response = await request(app).get(pathFor(INITIATIVE));
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toBe('public, max-age=300');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(response.body)).toEqual(PNG);
    expect(render).toHaveBeenCalledWith({ name: 'مبادرة', collectedAmount: '2350.00' });
    expect(queryFn.mock.calls[0][0]).toContain('archived_at IS NULL');
    expect(queryFn.mock.calls[0][0]).not.toContain('is_public');
    expect(queryFn.mock.calls[0][1]).toEqual([INITIATIVE]);

    await request(app).get(pathFor(INITIATIVE)).expect(200);
    expect(render).toHaveBeenCalledTimes(1);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['tampered signature', `/i/card/${INITIATIVE}.000000000000000000000000.png`],
    ['missing signature', `/i/card/${INITIATIVE}.png`],
    ['wrong extension', () => pathFor(INITIATIVE).replace('.png', '.jpg')],
    ['uppercase hex', () => pathFor(INITIATIVE).replace(/\.([0-9a-f]{24})\./, (m, sig) => `.${sig.toUpperCase()}.`)],
    ['garbage', '/i/card/..%2F..%2Fetc%2Fpasswd'],
  ])('%s -> bare 404 without querying', async (_label, path) => {
    const response = await request(app).get(typeof path === 'function' ? path() : path);
    expect(response.status).toBe(404);
    expect(response.text || '').toBe('');
    expect(queryFn).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  test('concurrent cold requests share one query and one render', async () => {
    let release;
    render.mockImplementation(() => new Promise((resolve) => { release = () => resolve(PNG); }));
    const pending = [1, 2, 3].map(() => request(app).get(pathFor(INITIATIVE)).then((r) => r));
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    const responses = await Promise.all(pending);
    responses.forEach((r) => expect(r.status).toBe(200));
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
  });

  test('unknown or archived initiative -> bare 404', async () => {
    queryFn.mockResolvedValue({ rows: [] });
    const response = await request(app).get(pathFor(INITIATIVE));
    expect(response.status).toBe(404);
    expect(response.text || '').toBe('');
    expect(render).not.toHaveBeenCalled();
  });

  test('render failure -> 503 without details', async () => {
    render.mockRejectedValue(new Error('boom /secret/path'));
    const response = await request(app).get(pathFor(INITIATIVE));
    expect(response.status).toBe(503);
    expect(response.text || '').toBe('');
  });
});

let canvasAvailable = true;
try { await import('canvas'); } catch { canvasAvailable = false; }

(canvasAvailable ? describe : describe.skip)('real render smoke test', () => {
  test('produces a 1200x628 PNG', async () => {
    const png = await renderInitiativeCard({ name: 'مبادرة تجريبية لدعم الأسر', collectedAmount: 2350 });
    expect(Buffer.isBuffer(png)).toBe(true);
    expect(png.subarray(0, 8)).toEqual(PNG);
    expect(png.readUInt32BE(16)).toBe(CARD_WIDTH);
    expect(png.readUInt32BE(20)).toBe(CARD_HEIGHT);
    expect(png.length).toBeGreaterThan(10000);
  });
});
