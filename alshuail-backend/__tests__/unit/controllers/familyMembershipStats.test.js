import {jest, test, expect, beforeEach} from '@jest/globals';
const query=jest.fn();
jest.unstable_mockModule('../../../src/services/database.js',()=>({query}));
jest.unstable_mockModule('../../../src/utils/logger.js',()=>({log:{error:jest.fn()}}));
const {getTreeStats}=await import('../../../src/controllers/family-tree.controller.js');
const {getBranches}=await import('../../../src/controllers/family-tree-extended.controller.js');
const response=()=>{const res={json:jest.fn(),status:jest.fn()};res.status.mockReturnValue(res);return res;};
beforeEach(()=>query.mockReset());
test('membership totals exclude tree-only people while generation data retains all people',async()=>{
 query.mockResolvedValueOnce({rows:[{total_members:371,active_members:359,pending_members:12}]})
 .mockResolvedValueOnce({rows:Array.from({length:398},(_,i)=>({id:String(i),generation_level:i%4}))});
 const res=response();await getTreeStats({},res);
 expect(res.json.mock.calls[0][0].data).toMatchObject({totalMembers:371,activeMembers:359,pendingApprovals:12,total_tree_people:398});
 expect(query.mock.calls[0][0]).toMatch(/FROM members WHERE deleted_at IS NULL/);
 expect(query.mock.calls[0][0]).not.toContain('family_tree_directory');
 expect(query.mock.calls[1][0]).toContain('family_tree_directory');
});
test('empty membership returns explicit zero counts even when tree people exist',async()=>{
 query.mockResolvedValueOnce({rows:[{total_members:0,active_members:0,pending_members:0}]})
 .mockResolvedValueOnce({rows:[{id:'ancestor',generation_level:0}]});
 const res=response();await getTreeStats({},res);
 expect(res.json.mock.calls[0][0].data).toMatchObject({totalMembers:0,activeMembers:0,total_tree_people:1});
});
test('branch member counts use membership records, not the tree directory',async()=>{
 query.mockResolvedValueOnce({rows:[{id:'branch'}]}).mockResolvedValueOnce({rows:[{count:3}]}).mockResolvedValueOnce({rows:[{count:1}]});
 const res=response();await getBranches({},res);
 expect(res.json.mock.calls[0][0].data[0]).toMatchObject({memberCount:3,pendingCount:1});
 for(const [sql] of query.mock.calls.slice(1)){expect(sql).toContain('FROM members');expect(sql).not.toContain('family_tree_directory');}
});
test('database failure does not manufacture member statistics',async()=>{
 query.mockRejectedValueOnce(new Error('offline'));const res=response();await getTreeStats({},res);
 expect(res.status).toHaveBeenCalledWith(500);expect(res.json.mock.calls[0][0].success).toBe(false);
});
