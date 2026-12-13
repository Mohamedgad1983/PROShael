import express from 'express';
import { query } from '../services/database.js';
import { log } from '../utils/logger.js';

export const APP_STORE_URL = 'https://apps.apple.com/app/id6757306315';
export const PUBLIC_SHARE_ORIGIN = 'https://api.alshailfund.com';

const SHARE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const ACTIVE_STATUS = new Set(['active', 'ongoing', 'in_progress']);

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

const formatAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(amount)
    : '—';
};

const progressPercent = (collected, target) => {
  const targetAmount = Number(target);
  const collectedAmount = Number(collected);
  if (!Number.isFinite(targetAmount) || targetAmount <= 0 || !Number.isFinite(collectedAmount)) {
    return 0;
  }
  return Math.min(100, Math.max(0, (collectedAmount / targetAmount) * 100));
};

const responseHeaders = (res, cacheControl = 'public, max-age=60, stale-while-revalidate=300') => {
  res.set({
    'Cache-Control': cacheControl,
    'Content-Language': 'ar',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
  });
};

const pageShell = ({ title, description, content, canonicalUrl }) => `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#3858d8">
  <meta name="description" content="${escapeHtml(description)}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="ar_SA">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <title>${escapeHtml(title)} | صندوق الشعيل</title>
  <style>
    :root { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Tahoma, Arial, sans-serif; color: #172033; background: #f4f6fc; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: linear-gradient(145deg, #edf2ff 0%, #f8f6ff 48%, #fff 100%); line-height: 1.8; }
    main { width: min(100% - 32px, 620px); margin-inline: auto; padding-block: 34px; }
    .brand { margin-block-end: 18px; color: #3858d8; font-size: 15px; font-weight: 800; text-align: center; }
    .card { overflow: hidden; border: 1px solid rgba(71, 89, 150, .14); border-radius: 28px; background: rgba(255, 255, 255, .96); box-shadow: 0 24px 70px rgba(46, 61, 120, .14); }
    .hero { padding: 30px 26px 24px; background: linear-gradient(135deg, #4269e8, #713daf); color: #fff; }
    .eyebrow { margin: 0 0 7px; font-size: 14px; font-weight: 700; opacity: .86; }
    h1 { margin: 0; font-size: clamp(26px, 7vw, 38px); line-height: 1.45; }
    .content { padding: 25px 24px 28px; }
    .description { margin: 0 0 22px; color: #536078; font-size: 17px; white-space: pre-line; }
    .amounts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-block: 20px; }
    .amount { padding: 15px; border-radius: 18px; background: #f5f7ff; }
    .amount small { display: block; color: #75809a; font-size: 13px; }
    .amount strong { display: block; margin-block-start: 3px; color: #243253; font-size: 19px; }
    .progress { height: 10px; overflow: hidden; border-radius: 999px; background: #e6eaf5; }
    .progress span { display: block; width: var(--progress); height: 100%; border-radius: inherit; background: linear-gradient(90deg, #4269e8, #8d42b5); }
    .hint { margin: 22px 0 14px; padding: 14px 16px; border-radius: 16px; background: #fff8e7; color: #6d5216; font-size: 15px; }
    .button { display: block; width: 100%; padding: 15px 18px; border-radius: 16px; background: #111; color: #fff; font-size: 17px; font-weight: 800; text-align: center; text-decoration: none; }
    .button:focus-visible { outline: 4px solid rgba(66, 105, 232, .3); outline-offset: 3px; }
    .footer { margin-block-start: 18px; color: #8490a8; font-size: 13px; text-align: center; }
    @media (max-width: 430px) { main { width: min(100% - 20px, 620px); padding-block: 18px; } .hero, .content { padding-inline: 20px; } }
  </style>
</head>
<body>
  <main>
    <div class="brand">صندوق عائلة شعيل العنزي</div>
    ${content}
    <div class="footer">الرابط الرسمي للمبادرة — لا تشارك بياناتك أو رمز التحقق مع أي شخص.</div>
  </main>
</body>
</html>`;

const initiativePage = (initiative, slug) => {
  const title = initiative.initiative_name || 'مبادرة صندوق الشعيل';
  const description = initiative.initiative_description
    || 'ساهم معنا في دعم هذه المبادرة العائلية.';
  const collected = formatAmount(initiative.collected_amount);
  const target = formatAmount(initiative.target_amount);
  const progress = progressPercent(initiative.collected_amount, initiative.target_amount);
  const active = ACTIVE_STATUS.has(String(initiative.status || '').toLowerCase());
  const canonicalUrl = `${PUBLIC_SHARE_ORIGIN}/i/${encodeURIComponent(slug)}`;
  const content = `
    <article class="card">
      <header class="hero">
        <p class="eyebrow">${active ? 'مبادرة متاحة للمساهمة' : 'مبادرة صندوق الشعيل'}</p>
        <h1>${escapeHtml(title)}</h1>
      </header>
      <section class="content">
        <p class="description">${escapeHtml(description)}</p>
        <div class="amounts" aria-label="ملخص المبادرة">
          <div class="amount"><small>تم جمع</small><strong>${escapeHtml(collected)} ر.س</strong></div>
          <div class="amount"><small>الهدف</small><strong>${escapeHtml(target)} ر.س</strong></div>
        </div>
        <div class="progress" role="progressbar" aria-label="نسبة إنجاز المبادرة" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress)}"><span style="--progress:${progress.toFixed(2)}%"></span></div>
        <p class="hint">للمساهمة بأمان، افتح تطبيق صندوق الشعيل واختر «المبادرات» ثم هذه المبادرة.</p>
        <a class="button" href="${APP_STORE_URL}" rel="noreferrer">فتح أو تحميل التطبيق</a>
      </section>
    </article>`;

  return pageShell({
    title,
    description,
    canonicalUrl,
    content,
  });
};

const notFoundPage = (slug) => pageShell({
  title: 'المبادرة غير متاحة',
  description: 'تعذر العثور على المبادرة المطلوبة.',
  canonicalUrl: `${PUBLIC_SHARE_ORIGIN}/i/${encodeURIComponent(slug)}`,
  content: `
    <section class="card content">
      <h1>المبادرة غير متاحة</h1>
      <p class="description">تحقق من الرابط أو افتح تطبيق صندوق الشعيل للاطلاع على المبادرات المتاحة.</p>
      <a class="button" href="${APP_STORE_URL}" rel="noreferrer">فتح أو تحميل التطبيق</a>
    </section>`,
});

const router = express.Router();

router.get('/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  if (!SHARE_SLUG_RE.test(slug)) {
    responseHeaders(res, 'no-store');
    return res.status(404).type('html').send(notFoundPage('not-found'));
  }

  try {
    const { rows } = await query(
      `SELECT id,
              COALESCE(NULLIF(title_ar, ''), NULLIF(name_ar, ''), NULLIF(title, '')) AS initiative_name,
              COALESCE(NULLIF(description_ar, ''), NULLIF(reason_ar, ''), NULLIF(description, '')) AS initiative_description,
              status,
              target_amount,
              COALESCE(collected_amount, current_amount, 0) AS collected_amount
         FROM initiatives
        WHERE LOWER(public_share_slug) = $1
          AND is_public = true
          AND archived_at IS NULL
        LIMIT 1`,
      [slug],
    );

    if (rows.length === 0) {
      responseHeaders(res, 'no-store');
      return res.status(404).type('html').send(notFoundPage(slug));
    }

    responseHeaders(res);
    return res.status(200).type('html').send(initiativePage(rows[0], slug));
  } catch (error) {
    log.error('Public initiative share page failed', {
      slug,
      errorCode: error?.code || null,
    });
    responseHeaders(res, 'no-store');
    return res.status(503).type('html').send(notFoundPage(slug));
  }
});

export default router;
