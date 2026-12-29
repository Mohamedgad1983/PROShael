/**
 * «أرقام الأعضاء» sheet: membership number, name and phone of every member,
 * exactly as stored, so the admin can check the numbers that were entered.
 */
export interface MemberPhoneSource {
  membership_number?: string | number | null;
  full_name?: string | null;
  full_name_ar?: string | null;
  phone?: string | null;
}

export const MEMBER_PHONES_HEADERS = ['رقم العضو', 'اسم العضو', 'رقم الجوال'];

const text = (value: unknown): string => (value == null ? '' : String(value).trim());

/** Rows sorted by membership number; members without one go last. */
export const memberPhoneRows = (members: MemberPhoneSource[]): string[][] =>
  members
    .map((member) => [
      text(member.membership_number),
      text(member.full_name) || text(member.full_name_ar),
      text(member.phone)
    ])
    .sort((a, b) => {
      if (!a[0] !== !b[0]) return a[0] ? -1 : 1;
      return a[0].localeCompare(b[0], 'en', { numeric: true });
    });

type PageLoader = (page: number, limit: number) => Promise<{
  success?: boolean;
  error?: string;
  data?: MemberPhoneSource[];
  members?: MemberPhoneSource[];
  pagination?: { pages?: number };
}>;

const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

/** Every member, whatever the page or filter shown on screen. */
export const loadAllMembers = async (loadPage: PageLoader): Promise<MemberPhoneSource[]> => {
  const all: MemberPhoneSource[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await loadPage(page, PAGE_SIZE);
    if (response.success === false) throw new Error(response.error || 'تعذر تحميل الأعضاء');
    const rows = response.data || response.members || [];
    all.push(...rows);
    const pages = response.pagination?.pages;
    if (rows.length < PAGE_SIZE || (pages != null && page >= pages)) break;
  }
  return all;
};

/** Members whose stored phone is empty: the ones the admin still has to fill in. */
export const withoutPhone = (members: MemberPhoneSource[]): MemberPhoneSource[] =>
  members.filter((member) => !text(member.phone));

export const downloadMemberPhonesSheet = async (
  members: MemberPhoneSource[],
  options: { missingOnly?: boolean } = {}
): Promise<number> => {
  const { exportWorkbook } = await import('./excelExport');
  // Values stay strings, so phone numbers keep their leading zeros and plus sign.
  const rows = memberPhoneRows(options.missingOnly ? withoutPhone(members) : members);
  const title = options.missingOnly ? 'أعضاء بدون أرقام' : 'أرقام الأعضاء';
  await exportWorkbook(
    [{
      name: title,
      data: [MEMBER_PHONES_HEADERS, ...rows],
      columns: [{ wch: 12 }, { wch: 38 }, { wch: 18 }]
    }],
    `${title.replace(/ /g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`
  );
  return rows.length;
};
