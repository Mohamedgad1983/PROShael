const ONES = Object.freeze([
  'صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة',
]);
const TEENS = Object.freeze({
  10: 'عشرة',
  11: 'أحد عشر',
  12: 'اثنا عشر',
  13: 'ثلاثة عشر',
  14: 'أربعة عشر',
  15: 'خمسة عشر',
  16: 'ستة عشر',
  17: 'سبعة عشر',
  18: 'ثمانية عشر',
  19: 'تسعة عشر',
});
const TENS = Object.freeze({
  20: 'عشرون', 30: 'ثلاثون', 40: 'أربعون', 50: 'خمسون',
  60: 'ستون', 70: 'سبعون', 80: 'ثمانون', 90: 'تسعون',
});
const HUNDREDS = Object.freeze({
  100: 'مائة', 200: 'مائتان', 300: 'ثلاثمائة', 400: 'أربعمائة',
  500: 'خمسمائة', 600: 'ستمائة', 700: 'سبعمائة', 800: 'ثمانمائة', 900: 'تسعمائة',
});

function join(parts) {
  return parts.filter(Boolean).join(' و');
}

function belowHundred(value) {
  if (value < 10) { return ONES[value]; }
  if (value < 20) { return TEENS[value]; }
  const tens = Math.floor(value / 10) * 10;
  const ones = value % 10;
  return ones === 0 ? TENS[tens] : join([ONES[ones], TENS[tens]]);
}

function belowThousand(value) {
  if (value < 100) { return belowHundred(value); }
  const hundreds = Math.floor(value / 100) * 100;
  const rest = value % 100;
  return rest === 0 ? HUNDREDS[hundreds] : join([HUNDREDS[hundreds], belowHundred(rest)]);
}

function integerWords(value) {
  if (value < 1000) { return belowThousand(value); }
  const thousands = Math.floor(value / 1000);
  const rest = value % 1000;
  let thousandsText;
  if (thousands === 1) {
    thousandsText = 'ألف';
  } else if (thousands === 2) {
    thousandsText = 'ألفان';
  } else if (thousands >= 3 && thousands <= 10) {
    thousandsText = `${belowHundred(thousands)} آلاف`;
  } else {
    thousandsText = `${belowThousand(thousands)} ألف`;
  }
  return rest === 0 ? thousandsText : join([thousandsText, belowThousand(rest)]);
}

/**
 * Deterministic Arabic wording for non-negative SAR values below one million.
 * Legal counsel must still approve the wording policy before rollout.
 */
export function amountToArabicWords(amount, currency = 'SAR') {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric >= 1_000_000) {
    const error = new Error('Amount is outside the supported Arabic wording range');
    error.code = 'AMOUNT_WORDS_OUT_OF_RANGE';
    throw error;
  }
  if (currency !== 'SAR') {
    const error = new Error('Arabic amount wording currently supports SAR only');
    error.code = 'AMOUNT_WORDS_CURRENCY_UNSUPPORTED';
    throw error;
  }
  const halalasTotal = Math.round(numeric * 100);
  const riyals = Math.floor(halalasTotal / 100);
  const halalas = halalasTotal % 100;
  const riyalWords = `${integerWords(riyals)} ريال سعودي`;
  const withHalalas = halalas > 0
    ? `${riyalWords} و${integerWords(halalas)} هللة`
    : riyalWords;
  return `${withHalalas} فقط لا غير`;
}

export default { amountToArabicWords };
