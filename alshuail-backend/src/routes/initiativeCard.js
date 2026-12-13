// Public, signed initiative card image: GET /i/card/<initiativeUuid>.<sig>.png
// Used as the IMAGE header of the WhatsApp initiative template, so Meta fetches
// it without auth. Only correctly signed links for non-archived initiatives
// render; anything else is a bare 404.
import express from 'express';
import { query } from '../services/database.js';
import { renderInitiativeCard, verifyInitiativeCardFile } from '../services/initiativeCardImage.js';
import { log } from '../utils/logger.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 50;

export async function fetchInitiativeCardData(initiativeId, queryFn = query) {
  const { rows } = await queryFn(
    `SELECT id,
            COALESCE(NULLIF(title_ar, ''), NULLIF(name_ar, ''), NULLIF(title, '')) AS initiative_name,
            COALESCE(collected_amount, current_amount, 0) AS collected_amount
       FROM initiatives
      WHERE id = $1
        AND archived_at IS NULL
      LIMIT 1`,
    [initiativeId],
  );
  return rows[0] || null;
}

export function createInitiativeCardRouter({
  queryFn = query,
  render = renderInitiativeCard,
  verify = verifyInitiativeCardFile,
  now = Date.now,
} = {}) {
  const cache = new Map();
  const inFlight = new Map();
  const router = express.Router();

  const pruneExpired = () => {
    const t = now();
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= t) { cache.delete(key); }
    }
  };

  const loadCard = async (initiativeId) => {
    const initiative = await fetchInitiativeCardData(initiativeId, queryFn);
    if (!initiative) { return null; }
    const png = await render({ name: initiative.initiative_name, collectedAmount: initiative.collected_amount });
    pruneExpired();
    if (cache.size >= CACHE_MAX_ENTRIES) { cache.delete(cache.keys().next().value); }
    cache.set(initiativeId, { png, expiresAt: now() + CACHE_TTL_MS });
    return png;
  };

  const notFound = (res) => res.status(404).set('Cache-Control', 'no-store').end();

  router.get('/:file', async (req, res) => {
    const initiativeId = verify(String(req.params.file || ''));
    if (!initiativeId) { return notFound(res); }
    try {
      const cached = cache.get(initiativeId);
      let png = cached && cached.expiresAt > now() ? cached.png : null;
      if (!png) {
        cache.delete(initiativeId);
        // Concurrent misses for the same initiative share one query + render.
        let pending = inFlight.get(initiativeId);
        if (!pending) {
          pending = loadCard(initiativeId).finally(() => inFlight.delete(initiativeId));
          inFlight.set(initiativeId, pending);
        }
        png = await pending;
        if (!png) { return notFound(res); }
      }
      res.set({
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
      });
      return res.status(200).send(png);
    } catch (error) {
      log.error('Initiative card image failed', { errorCode: error?.code || null });
      return res.status(503).set('Cache-Control', 'no-store').end();
    }
  });

  return router;
}

export default createInitiativeCardRouter();
