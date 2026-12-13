import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const databaseName = new URL(process.env.DATABASE_URL || 'postgres://localhost/invalid').pathname;
assert.equal(databaseName, '/codex_workflow_20260919', 'Disposable local database only');
assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');
const {query,pool} = await import('../../src/services/database.js');
const {WORKFLOW_LEGAL_TEMPLATES} = await import('../../src/services/workflowLegalTemplates.js');
const legal = await import('../../src/services/legalDocumentService.js');
const marriage = await import('../../src/services/marriageSupportService.js');
// Fail any accidental provider call; this script only exercises the local DB/PDF.
globalThis.fetch = async () => { throw new Error('Network disabled in local workflow rehearsal'); };
const ids = Array.from({length:4},()=>randomUUID());
try {
 for (const [i,id] of ids.entries()) await query("INSERT INTO members(id,full_name,phone,status) VALUES($1,$2,$3,'active')",[id,`مشارك اختبار محلي ${i+1}`,`+96655000000${i}`]);
 for (const id of ids) await query('INSERT INTO user_notification_preferences(member_id,enable_whatsapp,enable_push,enable_email) VALUES($1,false,false,false)',[id]);
 for (const template of WORKFLOW_LEGAL_TEMPLATES) {
  const result=await legal.createInstanceFromApprovedTemplate({templateKey:template.template_key,subjectType:template.document_type,subjectId:randomUUID(),amount:1000,currency:'SAR',amountWordsAr:'ألف ريال سعودي',payloadSnapshot:{application:{applicant_name:'معاينة اختبار محلية'}},participants:template.participant_roles_json.map((role,i)=>({role,memberId:ids[i],signingOrder:i+1}))});
  const document=await legal.getMemberDocument(result.instance.id,ids[0]);
  assert.equal(document.participants.length,template.participant_roles_json.length);
  const pdf=await legal.getMemberDocumentPdf(result.instance.id,ids[0]);
  assert.equal(pdf.buffer.subarray(0,5).toString(),'%PDF-');
  console.log(JSON.stringify({check:'approved_template_issue_and_pdf',key:template.template_key,participants:document.participants.length,pdf_bytes:pdf.buffer.length}));
 }
 const requestId=randomUUID();
 const sequence=(await query('SELECT COALESCE(max(sequence_in_year),0)+1 AS n FROM marriage_support_requests WHERE sequence_year=2099')).rows[0].n;
 await query(`INSERT INTO marriage_support_requests(id,sequence_number,sequence_year,sequence_in_year,member_id,applicant_name,national_id,spouse_name_ar,marriage_date,status,final_amount,witness_1_id,witness_2_id,committee_chair_id) VALUES($1,$2,2099,$3,$4,'طلب اختبار محلي','TEST','اختبار','2026-09-19','awaiting_signatures',1000,$5,$6,$7)`,[requestId,`2099-${String(sequence).padStart(4,'0')}`,sequence,...ids]);
 await query("UPDATE marriage_support_requests SET status='data_entered' WHERE id=$1",[requestId]);
 await query("UPDATE marriage_support_requests SET pdf_data_hash=$2,pdf_url='/test/legacy.pdf',pdf_generated_at='2026-01-01',status='awaiting_signatures' WHERE id=$1",[requestId,'a'.repeat(64)]);
 const repaired=await marriage.generatePdfAndStamp({requestId,changedById:null,actorRole:'local_rehearsal'});
 assert.ok(repaired.legal_document_instance_id);
 assert.equal(repaired.pdf_data_hash,'a'.repeat(64));
 assert.equal(repaired.pdf_url,'/test/legacy.pdf');
 await assert.rejects(query('UPDATE marriage_support_requests SET final_amount=9999 WHERE id=$1',[requestId]),{code:'23514'});
 const pdf=await legal.getMemberDocumentPdf(repaired.legal_document_instance_id,ids[0]);
 assert.equal(pdf.buffer.subarray(0,5).toString(),'%PDF-');
 assert.equal((await query('SELECT count(*)::int AS n FROM marriage_support_signatures WHERE request_id=$1',[requestId])).rows[0].n,0);
 console.log(JSON.stringify({check:'unsigned_legacy_marriage_repair',linked:true,signatures_created:0,pdf_bytes:pdf.buffer.length}));
} finally { await pool.end(); }
