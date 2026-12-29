import { loadAllMembers, memberPhoneRows, withoutPhone } from '../memberPhonesSheet';

describe('memberPhoneRows', () => {
  test('keeps number, name and phone as stored and sorts by membership number', () => {
    expect(memberPhoneRows([
      { membership_number: '10010', full_name: 'عضو ب', phone: '0501234567' },
      { membership_number: '10002', full_name: ' عضو أ ', phone: '+96550000000' },
      { membership_number: null, full_name_ar: 'بدون رقم', phone: null }
    ])).toEqual([
      ['10002', 'عضو أ', '+96550000000'],
      ['10010', 'عضو ب', '0501234567'],
      ['', 'بدون رقم', '']
    ]);
  });
});

describe('loadAllMembers', () => {
  test('walks every page until the last one', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ membership_number: String(i) }));
    const loader = jest.fn()
      .mockResolvedValueOnce({ success: true, data: full, pagination: { pages: 2 } })
      .mockResolvedValueOnce({ success: true, data: [{ membership_number: 'x' }], pagination: { pages: 2 } });
    const all = await loadAllMembers(loader);
    expect(all).toHaveLength(1001);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(loader).toHaveBeenLastCalledWith(2, 1000);
  });

  test('fails loudly instead of producing a partial sheet', async () => {
    await expect(loadAllMembers(async () => ({ success: false, error: 'Network error' })))
      .rejects.toThrow('Network error');
  });
});

describe('withoutPhone', () => {
  test('keeps only members whose phone is empty or blank', () => {
    expect(withoutPhone([
      { membership_number: '1', phone: '966500000000' },
      { membership_number: '2', phone: null },
      { membership_number: '3', phone: '  ' },
      { membership_number: '4' }
    ]).map((m) => m.membership_number)).toEqual(['2', '3', '4']);
  });
});
