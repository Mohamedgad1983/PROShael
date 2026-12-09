import { API_ORIGIN } from '../../../utils/apiConfig';
import { isBroujRole } from '../../../services/loanService';
import { fileUrl } from '../LoanRequestDetail';

describe('LoanRequestDetail financing-stage permissions', () => {
  test('allows the super admin to complete Brouj actions', () => {
    expect(isBroujRole('super_admin')).toBe(true);
    expect(isBroujRole('brouj_partner')).toBe(true);
  });

  test('does not grant Brouj actions to unrelated roles', () => {
    expect(isBroujRole('admin')).toBe(false);
    expect(isBroujRole('financial_manager')).toBe(false);
    expect(isBroujRole('member')).toBe(false);
  });
});

describe('LoanRequestDetail document URL handling', () => {
  test('preserves the relative signed document endpoint on the API origin', () => {
    expect(fileUrl('/api/documents/file/payload.signature?download=1')).toBe(
      `${API_ORIGIN}/api/documents/file/payload.signature?download=1`
    );
  });

  test('does not rewrite an absolute signed endpoint as a public upload path', () => {
    const signed = `${API_ORIGIN}/api/documents/file/payload.signature`;
    expect(fileUrl(signed)).toBe(signed);
  });

  test('retains legacy relative paths only as a migration fallback', () => {
    expect(fileUrl('member-1/loan-id_copy/id.pdf')).toBe(
      `${API_ORIGIN}/uploads/member-documents/member-1/loan-id_copy/id.pdf`
    );
  });

  test('rejects non-http protocols and empty values', () => {
    expect(fileUrl('ftp://files.example.test/private.pdf')).toBeNull();
    expect(fileUrl('')).toBeNull();
    expect(fileUrl(null)).toBeNull();
  });
});
