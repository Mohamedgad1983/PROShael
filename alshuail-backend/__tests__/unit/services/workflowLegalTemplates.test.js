import { test, expect } from '@jest/globals';
import { WORKFLOW_LEGAL_TEMPLATES, marriageTemplateKey, MARRIAGE_SUPPORT_ACKNOWLEDGMENT_AR } from '../../../src/services/workflowLegalTemplates.js';
import { FAMILY_FINANCING_TERMS_AR } from '../../../src/services/familyFinancingPolicy.js';

test.each([
  [null,null,['beneficiary','committee_chair']],
  ['a',null,['beneficiary','witness_1','committee_chair']],
  [null,'b',['beneficiary','witness_2','committee_chair']],
  ['a','b',['beneficiary','witness_1','witness_2','committee_chair']],
])('selects exactly the assigned witnesses (%s,%s)',(witness_1_id,witness_2_id,roles)=>{
  const key=marriageTemplateKey({witness_1_id,witness_2_id});
  const template=WORKFLOW_LEGAL_TEMPLATES.find(t=>t.template_key===key);
  expect(template.participant_roles_json).toEqual(roles);
  expect(template.content_json.sections.at(-1).paragraphs[0].text_ar).toBe(MARRIAGE_SUPPORT_ACKNOWLEDGMENT_AR);
});
test('financing migration preserves the previously displayed terms verbatim',()=>{
  const template=WORKFLOW_LEGAL_TEMPLATES.find(t=>t.template_key==='family_financing_declaration');
  expect(template.content_json.sections.at(-1).paragraphs.map(p=>p.text_ar).join('\n')).toBe(FAMILY_FINANCING_TERMS_AR);
});
