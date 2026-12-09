import { FAMILY_FINANCING_TERMS_AR, FAMILY_FINANCING_TERMS_VERSION } from './familyFinancingPolicy.js';

// Reuse the application's existing acknowledgment verbatim. This release moves
// it into the versioned document workflow; it introduces no new debt or terms.
export const MARRIAGE_SUPPORT_ACKNOWLEDGMENT_AR =
  'أقر أنا المستفيد الموقع أدناه بصحة جميع البيانات والمرفقات الواردة في هذا الإقرار، ' +
  'وبموافقتي على تفاصيل الاحتساب والمبلغ النهائي الموضح أعلاه، وعلى صرف دعم الزواج ' +
  'وفق لائحة صندوق عائلة شعيل العنزي. كما أتعهد بالالتزام بجميع الأحكام والالتزامات ' +
  'المترتبة على هذا الإقرار.';

export function marriageTemplateKey(request) {
  if (request.witness_1_id && request.witness_2_id) { return 'marriage_support_document_pack'; }
  if (request.witness_1_id) { return 'marriage_support_document_pack_witness_1'; }
  if (request.witness_2_id) { return 'marriage_support_document_pack_witness_2'; }
  return 'marriage_support_document_pack_no_witnesses';
}

const field = (label_ar, path) => ({ label_ar, path });
const marriageContent = {
  source: { kind: 'existing_application_terms', path: 'src/services/marriageSupportPdf.js', release: '2026-09-19' },
  sections: [
    { heading_ar: 'طلب دعم الزواج', fields: [
      field('رقم الطلب', 'application.request_number'),
      field('اسم مقدم الطلب', 'application.applicant_name'),
      field('رقم الهوية', 'application.national_id'),
      field('تاريخ الميلاد', 'application.date_of_birth'),
      field('اسم الزوجة', 'application.spouse_name'),
      field('تاريخ الزواج', 'application.marriage_date'),
    ] },
    { heading_ar: 'قرار اللجنة وتفاصيل الاحتساب', fields: [
      field('مجموع المساهمات', 'committee_decision.contributions_sum'),
      field('العانيات السابقة', 'committee_decision.previous_ananiyat_count'),
      field('رصيد الدعم الإضافي', 'committee_decision.additional_support_balance'),
      field('العانية الخاصة', 'committee_decision.special_ananiya_value'),
      field('الإجمالي الأولي', 'committee_decision.initial_total'),
      field('بعد الخصم', 'committee_decision.after_discount'),
      field('الرصيد التنافسي', 'committee_decision.competitive_balance'),
      field('المبلغ النهائي بالريال السعودي', 'committee_decision.final_amount'),
      field('المبلغ كتابةً', 'declaration.amount_words_ar'),
      field('تاريخ الاحتساب', 'committee_decision.calculated_at'),
    ] },
    { heading_ar: 'الإقرار', paragraphs: [{ text_ar: MARRIAGE_SUPPORT_ACKNOWLEDGMENT_AR }] },
  ],
};

export const WORKFLOW_LEGAL_TEMPLATES = [
  {
    template_key: 'family_financing_declaration', document_type: 'loan_request',
    version: 1, locale: 'ar', title_ar: 'طلب التمويل العائلي والإقرار',
    participant_roles_json: ['beneficiary'],
    content_json: {
      source: { kind: 'existing_application_terms', version: FAMILY_FINANCING_TERMS_VERSION },
      sections: [
        { heading_ar: 'بيانات مقدم الطلب', fields: [
          field('الاسم', 'applicant.name'), field('رقم الهوية', 'applicant.national_id'),
          field('تاريخ الميلاد', 'applicant.date_of_birth'),
        ] },
        { heading_ar: 'تفاصيل التمويل بالريال السعودي', fields: [
          field('قيمة السلعة', 'financing.principal'), field('الرسوم التشغيلية', 'financing.fee'),
          field('إجمالي التمويل', 'financing.total'), field('الراتب الشهري', 'financing.monthly_salary'),
          field('الالتزامات الشهرية', 'financing.monthly_obligations'),
        ] },
        { heading_ar: 'الإقرار والتعهد', paragraphs: FAMILY_FINANCING_TERMS_AR.split('\n').map(text_ar => ({ text_ar })) },
      ],
    },
  },
  ...[
    ['marriage_support_document_pack', ['beneficiary', 'witness_1', 'witness_2', 'committee_chair']],
    ['marriage_support_document_pack_witness_1', ['beneficiary', 'witness_1', 'committee_chair']],
    ['marriage_support_document_pack_witness_2', ['beneficiary', 'witness_2', 'committee_chair']],
    ['marriage_support_document_pack_no_witnesses', ['beneficiary', 'committee_chair']],
  ].map(([template_key, participant_roles_json]) => ({
    template_key, participant_roles_json, document_type: 'marriage_support_declaration',
    version: 1, locale: 'ar', title_ar: 'طلب دعم الزواج وقرار اللجنة والإقرار',
    content_json: marriageContent,
  })),
];
