import { query } from './database.js';
import { getMemberDocument } from './legalDocumentService.js';

const SUBJECTS = Object.freeze({
  loan_request: { table:'loan_requests', types:['loan_request'], template:'family_financing_declaration' },
  marriage_support_declaration: { table:'marriage_support_requests', types:['marriage_support_declaration','marriage_support_debt_acknowledgment'], template:'marriage_support_document_pack' },
});
export async function resolveLegalDocumentSubject({ subjectType, subjectId, memberId }, deps = {}) {
  const spec = SUBJECTS[subjectType];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!spec || !uuid.test(subjectId || '') || !uuid.test(memberId || '')) {
    throw Object.assign(new Error('بيانات الطلب غير صالحة'), {statusCode:400});
  }
  const run = deps.query || query;
  // Participant ownership is authoritative even for a document prepared before
  // a loan request exists. Never permit access by subject ID alone.
  const docs = await run(`SELECT i.id FROM legal_document_instances i
    JOIN legal_document_participants p ON p.instance_id=i.id
    WHERE i.subject_type=ANY($1::text[]) AND i.subject_id=$2 AND p.member_id=$3
      AND i.status IN ('awaiting_acceptance','fully_accepted','completed')
    ORDER BY i.issued_at DESC LIMIT 1`, [spec.types,subjectId,memberId]);
  if (docs.rows[0]) {
    return {available:true,document:await (deps.getDocument || getMemberDocument)(docs.rows[0].id,memberId)};
  }
  const participants = subjectType === 'loan_request' ? 'member_id=$2' : '(member_id=$2 OR witness_1_id=$2 OR witness_2_id=$2 OR committee_chair_id=$2)';
  const records = await run(`SELECT status FROM ${spec.table} WHERE id=$1 AND ${participants}`, [subjectId,memberId]);
  if (!records.rows[0]) { throw Object.assign(new Error('الطلب غير موجود'),{statusCode:404}); }
  if (['completed','rejected','cancelled'].includes(records.rows[0].status)) {
    return {available:false,code:'HISTORICAL_REQUEST_WITHOUT_DOCUMENT',request_status:records.rows[0].status,
      message:'هذا طلب سابق لا توجد له وثيقة قبول إلكتروني. يمكنك مراجعة تفاصيل الطلب ومرفقاته، ولا تحتاج إلى توقيع جديد.'};
  }
  const templates = await run(`SELECT id FROM legal_document_templates WHERE template_key=$1 AND status='approved'
    AND effective_at<=NOW() AND retired_at IS NULL LIMIT 1`,[spec.template]);
  const code = templates.rows.length ? 'DOCUMENT_NOT_ISSUED' : 'LEGAL_TEMPLATE_NOT_READY';
  const message = code === 'LEGAL_TEMPLATE_NOT_READY'
    ? 'الوثيقة غير جاهزة بعد. تحتاج إدارة الصندوق إلى اعتماد قالب الوثيقة وإصدار نسخة لهذا الطلب. لا يلزم إعادة تقديم الطلب.'
    : subjectType === 'loan_request'
      ? 'لا توجد وثيقة إلكترونية مرتبطة بهذا الطلب. يرجى مراجعة إدارة الصندوق لإصدارها، ولا يلزم إعادة تقديم الطلب.'
      : 'وثيقة دعم الزواج لم تُصدر بعد. ستظهر هنا بعد تجهيزها من لجنة دعم الزواج.';
  return {available:false,code,message,request_status:records.rows[0].status};
}
