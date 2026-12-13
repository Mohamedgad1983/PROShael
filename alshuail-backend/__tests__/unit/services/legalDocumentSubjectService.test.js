import { jest, test, expect } from '@jest/globals';
jest.unstable_mockModule('../../../src/services/database.js',()=>({query:jest.fn()}));
jest.unstable_mockModule('../../../src/services/legalDocumentService.js',()=>({getMemberDocument:jest.fn()}));
const {resolveLegalDocumentSubject}=await import('../../../src/services/legalDocumentSubjectService.js');
const memberId='11111111-1111-4111-8111-111111111111',subjectId='22222222-2222-4222-8222-222222222222';
test.each(['loan_request','marriage_support_declaration'])('%s diagnoses missing approved templates without creating or signing anything',async(subjectType)=>{
 const query=jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{status:'awaiting_signatures'}]}).mockResolvedValueOnce({rows:[]});
 const result=await resolveLegalDocumentSubject({subjectType,subjectId,memberId},{query});
 expect(result).toMatchObject({available:false,code:'LEGAL_TEMPLATE_NOT_READY'});
 expect(query.mock.calls.every(([sql])=>sql.startsWith('SELECT'))).toBe(true);
});
test('another member cannot discover request state',async()=>{
 const query=jest.fn().mockResolvedValue({rows:[]});
 await expect(resolveLegalDocumentSubject({subjectType:'loan_request',subjectId,memberId},{query})).rejects.toMatchObject({statusCode:404});
 expect(query).toHaveBeenCalledTimes(2);
});
test('resolves an existing participant document and loads its immutable snapshot',async()=>{
 const query=jest.fn().mockResolvedValue({rows:[{id:subjectId}]});
 const getDocument=jest.fn().mockResolvedValue({id:subjectId});
 expect(await resolveLegalDocumentSubject({subjectType:'loan_request',subjectId,memberId},{query,getDocument})).toEqual({available:true,document:{id:subjectId}});
 expect(getDocument).toHaveBeenCalledWith(subjectId,memberId);
});
