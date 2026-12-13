import { query } from './database.js';

const roleForWorkflow = role => ({ applicant: 'beneficiary', declarant: 'beneficiary', approver: 'committee_chair', fund_representative: 'committee_chair' }[role] || role);

/** Read the issued document's acceptance ledger; never copy or invent signatures. */
export async function attachMarriageSignatureState(request, executor = query) {
  if (!request?.legal_document_instance_id) { return request; }
  const { rows } = await executor(`SELECT p.id,p.member_id,p.role,p.signing_order,p.status,
      p.display_name_snapshot,p.accepted_at,i.status AS document_status,
      a.id AS acceptance_id,a.method,a.receipt_number
    FROM legal_document_instances i JOIN legal_document_participants p ON p.instance_id=i.id
    LEFT JOIN legal_document_acceptances a ON a.participant_id=p.id AND a.instance_id=i.id
    WHERE i.id=$1 AND i.subject_id=$2
      AND i.subject_type IN ('marriage_support_declaration','marriage_support_debt_acknowledgment')
    ORDER BY p.signing_order`, [request.legal_document_instance_id, request.id]);
  const participants = rows.map(row => ({
    id: row.id, member_id: row.member_id, role: roleForWorkflow(row.role),
    signing_order: row.signing_order, status: row.status, name: row.display_name_snapshot,
  }));
  const signatures = rows.filter(row => row.status === 'accepted' && row.acceptance_id).map(row => ({
    id: row.acceptance_id, signer_role: roleForWorkflow(row.role), signer_member_id: row.member_id,
    signer_name: row.display_name_snapshot, signed_at: row.accepted_at,
    signature_method: row.method, receipt_number: row.receipt_number,
  }));
  const next = participants.find(p => p.status !== 'accepted');
  return {
    ...request, signatures, signing_participants: participants,
    legal_document_status: rows[0]?.document_status || null,
    document_ready: rows.length > 0 && ['awaiting_acceptance','fully_accepted','completed'].includes(rows[0].document_status),
    signature_summary: {
      signed_count: signatures.length, total_count: participants.length,
      next_signer_role: next?.role || null, next_signer_name: next?.name || null,
    },
  };
}
