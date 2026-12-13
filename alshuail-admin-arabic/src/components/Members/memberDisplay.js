// Use the same membership status that the API filters and the member editor use.
export function getMemberStatus(member) {
  const value = member.membership_status || member.status || 'unknown';
  const labels = { active: 'نشط', inactive: 'غير نشط', suspended: 'موقوف', pending: 'قيد الانتظار', deceased: 'متوفى' };
  return { value: labels[value] ? value : 'unknown', label: labels[value] || 'غير محدد' };
}
