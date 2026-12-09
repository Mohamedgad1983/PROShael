import express from 'express';

export const IOS_APP_ID = 'BNJQJM8RW8.com.alshuailfund.app';

export const appleAppSiteAssociation = Object.freeze({
  applinks: Object.freeze({
    apps: Object.freeze([]),
    details: Object.freeze([
      Object.freeze({
        appID: IOS_APP_ID,
        paths: Object.freeze(['/legal-documents/*']),
      }),
    ]),
  }),
});

const router = express.Router();

const serveAssociation = (_req, res) => {
  res
    .status(200)
    .type('application/json')
    .set('Cache-Control', 'public, max-age=3600')
    .send(appleAppSiteAssociation);
};

router.get('/.well-known/apple-app-site-association', serveAssociation);
router.get('/apple-app-site-association', serveAssociation);

export default router;
