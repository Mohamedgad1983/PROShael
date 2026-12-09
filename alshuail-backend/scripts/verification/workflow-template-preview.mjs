import { mkdir, writeFile } from 'node:fs/promises';
import { WORKFLOW_LEGAL_TEMPLATES } from '../../src/services/workflowLegalTemplates.js';
import { generateLegalDocumentPdfBuffer } from '../../src/services/legalDocumentPdf.js';

const output = new URL('../../../output/pdf/', import.meta.url);
await mkdir(output, { recursive: true });
for (const key of ['family_financing_declaration', 'marriage_support_document_pack']) {
  const template = WORKFLOW_LEGAL_TEMPLATES.find(t => t.template_key === key);
  const data = {
    applicant: { name:'عضو تجريبي لمعاينة التنسيق', national_id:'••••1234', date_of_birth:'1990-01-01' },
    financing: { principal:'6000.00', fee:'800.00', total:'6800.00', monthly_salary:'12000.00', monthly_obligations:'1500.00' },
    application: { request_number:'معاينة فقط', applicant_name:'مستفيد تجريبي', national_id:'••••1234', date_of_birth:'1990-01-01', spouse_name:'بيانات تجريبية', marriage_date:'2026-09-19' },
    committee_decision: { contributions_sum:'10000.00', previous_ananiyat_count:0, additional_support_balance:'0.00', special_ananiya_value:'0.00', initial_total:'10000.00', after_discount:'7500.00', competitive_balance:'10000.00', final_amount:'10000.00', calculated_at:'2026-09-19' },
    declaration: { amount_words_ar:'عشرة آلاف ريال سعودي فقط لا غير' },
  };
  const buffer = await generateLegalDocumentPdfBuffer({
    id:'11111111-1111-4111-8111-111111111111', document_number:'PREVIEW-20260919',
    template_key:key, template_version:1, template_content_hash:'0'.repeat(64),
    document_hash:'0'.repeat(64), subject_type:template.document_type,
    subject_id:'22222222-2222-4222-8222-222222222222', status:'awaiting_acceptance',
    amount:key.startsWith('family')?6800:10000, currency:'SAR', issued_at:'2026-09-19',
    amount_words_ar:key.startsWith('family')?'ستة آلاف وثمانمائة ريال سعودي فقط لا غير':data.declaration.amount_words_ar,
    payload_snapshot:{title_ar:template.title_ar+' (معاينة تجريبية)',content_json:template.content_json,data},
    participants:template.participant_roles_json.map((role,index)=>({id:String(index),role,signing_order:index+1,display_name_snapshot:'مشارك تجريبي '+(index+1),status:'pending'})), acceptances:[],
  });
  await writeFile(new URL(key+'-preview.pdf',output),buffer);
  console.log(key,buffer.length);
}
