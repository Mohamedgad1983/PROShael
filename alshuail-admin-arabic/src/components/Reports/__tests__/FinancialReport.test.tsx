import { reportDate, reportNumber } from '../FinancialReport';

describe('financial report source values', () => {
  test('renders the original payment instant in Umm al-Qura in the Saudi timezone', () => {
    const value = '2026-09-05T22:30:00.000Z';
    expect(reportDate(value)).toBe(new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', {
      year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Riyadh',
    }).format(new Date(value)));
    expect(reportDate(value)).toContain('١٤٤٨');
  });
  test.each([null, undefined, '', 'invalid-date'])('does not invent a date for %s', value => {
    expect(reportDate(value)).toBe('غير متوفر');
  });
  test('formats PostgreSQL numeric strings without dropping zero or missing values', () => {
    expect(reportNumber('100000.00')).toBe('100,000');
    expect(reportNumber('0.00')).toBe('0');
    expect(reportNumber(null)).toBe('—');
  });
});
