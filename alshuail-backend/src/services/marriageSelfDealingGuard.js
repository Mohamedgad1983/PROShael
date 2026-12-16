/**
 * Self-dealing guard for the admin marriage-support workflow.
 *
 * The marriage committee chair is an existing member with a linked staff
 * account and may perform every committee step plus the final chairman
 * approval and the disbursement. He must never handle a request filed in
 * his own name (review, financial inputs, witnesses, debt document, approval
 * or payout). super_admin is exempt: it is the fund owner's independent check
 * and the account that handles a chair's own request.
 *
 * The guard fails closed: if the actor's linked member cannot be resolved the
 * error propagates and the action answers 500 instead of proceeding.
 */

import { query } from './database.js';
import { resolveActorIdentityIds } from './workflowParticipantService.js';

export const SELF_APPROVAL_FORBIDDEN_CODE = 'SELF_APPROVAL_FORBIDDEN';

export const SELF_APPROVAL_FORBIDDEN_BODY = Object.freeze({
  success: false,
  code: SELF_APPROVAL_FORBIDDEN_CODE,
  error: 'لا يمكنك معالجة طلب دعم زواج مقدم باسمك؛ يتولاه رئيس الصندوق',
});

function identityIdsOf(req) {
  if (Array.isArray(req.actorIdentityIds) && req.actorIdentityIds.length) {
    return Promise.resolve(req.actorIdentityIds.map(String));
  }
  return resolveActorIdentityIds(req.user, { query });
}

/** True when the actor (or his linked member) is the request's beneficiary. */
export async function isOwnMarriageRequest(req, request) {
  if (!request?.member_id || req.user?.role === 'super_admin') {return false;}
  const ids = await identityIdsOf(req);
  return ids.some((id) => String(id) === String(request.member_id));
}

/**
 * Loads the request's beneficiary and sends 403 SELF_APPROVAL_FORBIDDEN when
 * the actor is that beneficiary. Returns true when a response was sent. A
 * missing request is left to the action itself (it answers 404).
 */
export async function refuseOwnMarriageRequest(req, res) {
  if (req.user?.role === 'super_admin') {return false;}
  const { rows } = await query(
    'SELECT member_id FROM marriage_support_requests WHERE id = $1',
    [req.params.id]
  );
  if (await isOwnMarriageRequest(req, rows?.[0])) {
    res.status(403).json(SELF_APPROVAL_FORBIDDEN_BODY);
    return true;
  }
  return false;
}
