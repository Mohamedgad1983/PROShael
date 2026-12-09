import { describe, expect, test } from '@jest/globals';
import { amountToArabicWords } from '../../../src/utils/arabicAmountWords.js';

describe('Arabic SAR amount wording', () => {
  test.each([
    [1000, 'ألف ريال سعودي فقط لا غير'],
    [3300, 'ثلاثة آلاف وثلاثمائة ريال سعودي فقط لا غير'],
    [6600, 'ستة آلاف وستمائة ريال سعودي فقط لا غير'],
    [11000, 'أحد عشر ألف ريال سعودي فقط لا غير'],
    [12200.5, 'اثنا عشر ألف ومائتان ريال سعودي وخمسون هللة فقط لا غير'],
  ])('formats %s deterministically', (amount, expected) => {
    expect(amountToArabicWords(amount)).toBe(expected);
  });

  test('fails closed outside the approved currency/range', () => {
    expect(() => amountToArabicWords(-1)).toThrow(expect.objectContaining({
      code: 'AMOUNT_WORDS_OUT_OF_RANGE',
    }));
    expect(() => amountToArabicWords(1, 'KWD')).toThrow(expect.objectContaining({
      code: 'AMOUNT_WORDS_CURRENCY_UNSUPPORTED',
    }));
  });
});
