import express from 'express';
import request from 'supertest';
import { describe, expect, test } from '@jest/globals';
import router, {
  IOS_APP_ID,
  appleAppSiteAssociation,
} from '../../../src/routes/appleAppSiteAssociation.js';

const app = express();
app.use(router);

describe('Apple App Site Association', () => {
  test.each([
    '/.well-known/apple-app-site-association',
    '/apple-app-site-association',
  ])('serves the signed iOS legal-document allow-list at %s', async (path) => {
    const response = await request(app).get(path);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.headers['cache-control']).toBe('public, max-age=3600');
    expect(response.body).toEqual(appleAppSiteAssociation);
    expect(response.body.applinks.details).toEqual([
      {
        appID: IOS_APP_ID,
        paths: ['/legal-documents/*'],
      },
    ]);
  });

  test('does not claim unrelated API or payment paths', () => {
    const [details] = appleAppSiteAssociation.applinks.details;

    expect(details.paths).toEqual(['/legal-documents/*']);
    expect(details.paths).not.toContain('*');
  });
});
