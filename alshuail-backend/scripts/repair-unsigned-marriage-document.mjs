// Operator repair for an unsigned request. It never records an acceptance.
import assert from 'node:assert/strict';
import { query, getClient, pool } from '../src/services/database.js';
import { generatePdfAndStamp } from '../src/services/marriageSupportService.js';
import { getMemberDocument, getMemberDocumentPdf } from '../src/services/legalDocumentService.js';
const arg = key => process.argv.find(v => v.startsWith(`--${key}=`))?.slice(key.length+3);
const requestId=arg('request-id');
const chairId=arg('chair-member-id');
const authorization=arg('authorization-reference');
const apply=process.argv.includes('--apply');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
assert.ok(uuid.test(requestId || '') && uuid.test(chairId || ''),'Request and explicitly selected chair member IDs are required');
assert.ok(!apply || authorization,'Applying the repair requires its user authorization reference');
let memberId;
try {
 const client=await getClient();
 try {
  await client.query('BEGIN');
  const request=(await client.query('SELECT * FROM marriage_support_requests WHERE id=$1 FOR UPDATE',[requestId])).rows[0];
  assert.ok(request && request.status==='awaiting_signatures' && !request.legal_document_instance_id,'Only an unsigned legacy request without a legal document is eligible');
  assert.equal((await client.query('SELECT count(*)::int AS n FROM marriage_support_signatures WHERE request_id=$1',[requestId])).rows[0].n,0,'Prior signatures prohibit automatic repair');
  assert.ok(![request.member_id,request.witness_1_id,request.witness_2_id].includes(chairId),'Committee signer must be distinct from the beneficiary and witnesses');
  assert.equal((await client.query('SELECT id FROM members WHERE id=$1 AND COALESCE(is_active,true)',[chairId])).rows.length,1,'An active existing membership is required');
  memberId=request.member_id;
  if(apply){
   await client.query('UPDATE marriage_support_requests SET committee_chair_id=$1 WHERE id=$2',[chairId,requestId]);
   await client.query(`INSERT INTO marriage_support_status_history(request_id,from_status,to_status,changed_by_id,actor_role,note,metadata) VALUES($1,'awaiting_signatures','awaiting_signatures',NULL,'system_release',$2,$3::jsonb)`,[requestId,'تحديد عضوية الموقّع عن اللجنة بناءً على توجيه مالك النظام؛ لم يُسجل أي توقيع.',JSON.stringify({operation:'assign_committee_signer_for_unsigned_legal_repair',authorization_reference:authorization,previous_chair_id:request.committee_chair_id,chair_member_id:chairId})]);
   await client.query('COMMIT');
  } else { await client.query('ROLLBACK'); }
 } catch(error){await client.query('ROLLBACK');throw error;} finally{client.release();}
 if(!apply){console.log(JSON.stringify({eligible:true,applied:false}));}
 else {
  const repaired=await generatePdfAndStamp({requestId,changedById:null,actorRole:'system_release'});
  const document=await getMemberDocument(repaired.legal_document_instance_id,memberId);
  const pdf=await getMemberDocumentPdf(document.id,memberId);
  assert.equal(pdf.buffer.subarray(0,5).toString(),'%PDF-');
  assert.equal(document.acceptances.length,0);
  console.log(JSON.stringify({applied:true,document_number:document.document_number,participants:document.participants.length,acceptances:0,pdf_bytes:pdf.buffer.length}));
 }
} finally{await pool.end();}
