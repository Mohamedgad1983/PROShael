import axios from 'axios';
import { isChairmanRole, isCommitteeRole, marriageSupportService } from '../marriageSupportService';

describe('marriage support role helpers', () => {
  test('the committee chair can perform the chairman steps', () => {
    expect(isChairmanRole('marriage_committee_chair')).toBe(true);
    expect(isChairmanRole('super_admin')).toBe(true);
  });

  test.each(['admin', 'financial_manager', 'committee_witness', 'member', undefined])('%s is not a chairman', (role) => {
    expect(isChairmanRole(role as string | undefined)).toBe(false);
  });

  test('committee role is unchanged', () => {
    expect(isCommitteeRole('marriage_committee_chair')).toBe(true);
    expect(isCommitteeRole('super_admin')).toBe(true);
    expect(isCommitteeRole('admin')).toBe(false);
  });
});

describe('searchWitnessCandidates', () => {
  test('uses the narrow committee candidates endpoint', async () => {
    const instance = (axios as unknown as { __instance: { get: jest.Mock } }).__instance;
    instance.get.mockResolvedValueOnce({
      data: { success: true, data: [{ id: 'm-1', full_name: 'عضو تجريبي', membership_number: 'T-1' }] },
    });

    const result = await marriageSupportService.searchWitnessCandidates('عضو');

    expect(instance.get).toHaveBeenCalledWith('/admin/marriage-support/candidates', { params: { q: 'عضو' } });
    expect(result).toEqual([{ id: 'm-1', full_name: 'عضو تجريبي', membership_number: 'T-1' }]);
  });
});

jest.mock('axios', () => {
  const instance = {
    get: jest.fn(),
    post: jest.fn(),
    interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
  };
  return { __esModule: true, default: { create: () => instance, __instance: instance } };
});
