/**
 * Ported from origin/main and adapted to this branch's policy module, which is
 * at FAMILY_FINANCING_POLICY_VERSION 4 / terms v4 (origin/main asserted v2).
 */
import { describe, expect, test } from '@jest/globals';
import {
  FAMILY_FINANCING_POLICY_VERSION,
  FAMILY_FINANCING_TERMS_AR,
  FAMILY_FINANCING_TERMS_VERSION,
  FAMILY_FINANCING_TIERS,
  normalizeFamilyFinancingTiers,
  resolveFamilyFinancingTier,
} from '../../../src/services/familyFinancingPolicy.js';

describe('family financing fee policy', () => {
  test.each([
    [3000, 500, 3500],
    [6000, 800, 6800],
    [10000, 1400, 11400],
  ])('maps principal %i to fee %i and total %i', (principal, fee, total) => {
    expect(resolveFamilyFinancingTier(principal)).toEqual({ principal, fee, total });
  });

  test('accepts numeric strings for an approved package', () => {
    expect(resolveFamilyFinancingTier('6000.00')).toEqual({ principal: 6000, fee: 800, total: 6800 });
  });

  test('rejects values outside the three approved packages', () => {
    expect(() => resolveFamilyFinancingTier(4500)).toThrow('باقات التمويل المعتمدة');
    expect(() => resolveFamilyFinancingTier(4500)).toThrow(expect.objectContaining({ code: 'INVALID_FINANCING_TIER' }));
  });

  test('ignores administrator-supplied tiers (fees are server-owned policy)', () => {
    expect(() => resolveFamilyFinancingTier(4500, [{ principal: 4500, fee: 100 }]))
      .toThrow('باقات التمويل المعتمدة');
    expect(resolveFamilyFinancingTier(3000, [{ principal: 3000, fee: 1 }]))
      .toEqual({ principal: 3000, fee: 500, total: 3500 });
  });

  test('uses canonical values when database settings are malformed', () => {
    expect(normalizeFamilyFinancingTiers('not-json')).toEqual(FAMILY_FINANCING_TIERS);
    expect(normalizeFamilyFinancingTiers([{ principal: 0, fee: -1 }]))
      .toEqual(FAMILY_FINANCING_TIERS);
  });

  test('returns copies so callers cannot mutate the frozen policy', () => {
    const tiers = normalizeFamilyFinancingTiers();
    tiers[0].fee = 0;
    expect(FAMILY_FINANCING_TIERS[0].fee).toBe(500);
    expect(Object.isFrozen(FAMILY_FINANCING_TIERS[0])).toBe(true);
  });

  test('keeps the complete base acknowledgment and app settlement clause versioned', () => {
    expect(FAMILY_FINANCING_POLICY_VERSION).toBe(4);
    expect(FAMILY_FINANCING_TERMS_VERSION).toBe('family_financing_terms_ar_v4_2026-08-17');
    expect(FAMILY_FINANCING_TERMS_AR).toContain('مؤسسة بروز الريادة');
    expect(FAMILY_FINANCING_TERMS_AR).toContain('ألتزم باستلام السلعة فور جهوزيتها');
    expect(FAMILY_FINANCING_TERMS_AR).toContain('إخلاء مسؤولية صندوق الشعيل');
    expect(FAMILY_FINANCING_TERMS_AR).toContain('بحد أقصى 12 شهراً');
    expect(FAMILY_FINANCING_TERMS_AR).toContain('السداد المبكر لكامل المبلغ المتبقي عبر التطبيق');
    expect(FAMILY_FINANCING_TERMS_AR).not.toContain('Apple Pay');
  });
});
