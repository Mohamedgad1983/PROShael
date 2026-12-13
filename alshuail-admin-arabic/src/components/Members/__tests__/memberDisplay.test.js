import { getMemberStatus } from '../memberDisplay';

test('uses membership status even when the legacy status disagrees', () => {
  expect(getMemberStatus({ membership_status: 'active', status: 'inactive' }).label).toBe('نشط');
  expect(getMemberStatus({ membership_status: 'inactive', status: 'active' }).label).toBe('غير نشط');
});
test('does not invent an inactive status when the value is missing', () => {
  expect(getMemberStatus({}).label).toBe('غير محدد');
  expect(getMemberStatus({ status: 'active' }).label).toBe('نشط');
});
