/**
 * Attach the workflow member identity of the authenticated actor.
 *
 * Staff accounts live in the `users` table and authenticate with users.id,
 * while workflow assignments (witnesses, committee signer, legal-document
 * participants) store members.id. This middleware resolves ONLY the explicit
 * account link (users.member_id / members.user_id) — never names, phones or
 * emails — and falls back to the raw id, so an unlinked account keeps exactly
 * the access it had before.
 *
 *   req.actorMemberId     linked member id (or the raw id)
 *   req.actorIdentityIds  [memberId, accountId] without duplicates
 *
 * With { replaceUserId: true } req.user.id is swapped for the member id (the
 * original is kept as req.user.account_id) for routers whose handlers are
 * written purely in member terms.
 */
import { resolveActorIdentityIds } from '../services/workflowParticipantService.js';
import { log } from '../utils/logger.js';

export function attachActorMemberIdentity({ replaceUserId = false } = {}, deps = {}) {
  return async function actorMemberIdentity(req, _res, next) {
    const rawId = req.user?.id;
    let ids = rawId ? [String(rawId)] : [];
    try {
      ids = await resolveActorIdentityIds(req.user, deps);
    } catch (error) {
      log.warn('[actorMemberIdentity] member link lookup failed; using account id', {
        error: error?.message,
      });
    }
    req.actorIdentityIds = ids;
    req.actorMemberId = ids[0] || rawId;
    if (replaceUserId && req.user && req.actorMemberId && String(req.actorMemberId) !== String(rawId)) {
      req.user = { ...req.user, account_id: rawId, id: req.actorMemberId };
    }
    next();
  };
}

export default attachActorMemberIdentity;
