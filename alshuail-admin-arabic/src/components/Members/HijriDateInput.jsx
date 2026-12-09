import { toGregorian,toHijri } from 'hijri-converter';
import React,{ memo,useEffect,useId,useState } from 'react';

import { logger } from '../../utils/logger';

const HIJRI_MONTHS = [
  { value: 1, label: 'محرم' },
  { value: 2, label: 'صفر' },
  { value: 3, label: 'ربيع الأول' },
  { value: 4, label: 'ربيع الثاني' },
  { value: 5, label: 'جمادى الأولى' },
  { value: 6, label: 'جمادى الآخرة' },
  { value: 7, label: 'رجب' },
  { value: 8, label: 'شعبان' },
  { value: 9, label: 'رمضان' },
  { value: 10, label: 'شوال' },
  { value: 11, label: 'ذو القعدة' },
  { value: 12, label: 'ذو الحجة' }
];

const HijriDateInput = ({ label, value, onChange, className = 'form-input' }) => {
  const fieldId = useId();
  const [gregorianDate, setGregorianDate] = useState('');
  const [hijriYear, setHijriYear] = useState('');
  const [hijriMonth, setHijriMonth] = useState('');
  const [hijriDay, setHijriDay] = useState('');

  // Initialize dates from value prop
  useEffect(() => {
    if (value) {
      const normalizedDate = String(value).slice(0, 10);
      const date = new Date(`${normalizedDate}T12:00:00`);
      if (!isNaN(date.getTime())) {
        // Set Gregorian date
        setGregorianDate(normalizedDate);

        // Convert to Hijri
        const hijri = toHijri(
          date.getFullYear(),
          date.getMonth() + 1,
          date.getDate()
        );
        setHijriYear(hijri.hy.toString());
        setHijriMonth(hijri.hm.toString());
        setHijriDay(hijri.hd.toString());
      }
    } else {
      // Clear all fields if no value
      setGregorianDate('');
      setHijriYear('');
      setHijriMonth('');
      setHijriDay('');
    }
  }, [value]);

  // Handle Gregorian date change
  const handleGregorianChange = (e) => {
    const newDate = e.target.value;
    setGregorianDate(newDate);

    if (newDate) {
      const date = new Date(`${newDate}T12:00:00`);
      // Convert to Hijri
      const hijri = toHijri(
        date.getFullYear(),
        date.getMonth() + 1,
        date.getDate()
      );
      setHijriYear(hijri.hy.toString());
      setHijriMonth(hijri.hm.toString());
      setHijriDay(hijri.hd.toString());

      // Notify parent with Gregorian date
      onChange(newDate);
    } else {
      // Clear Hijri fields
      setHijriYear('');
      setHijriMonth('');
      setHijriDay('');
      onChange('');
    }
  };

  // Handle Hijri date change
  const handleHijriChange = (field, newValue) => {
    let year = hijriYear;
    let month = hijriMonth;
    let day = hijriDay;

    if (field === 'year') year = newValue;
    if (field === 'month') month = newValue;
    if (field === 'day') day = newValue;

    // Update state
    if (field === 'year') setHijriYear(newValue);
    if (field === 'month') setHijriMonth(newValue);
    if (field === 'day') setHijriDay(newValue);

    // If all fields are filled, convert to Gregorian
    if (year && month && day) {
      try {
        const gregorian = toGregorian(
          parseInt(year),
          parseInt(month),
          parseInt(day)
        );

        // Format as YYYY-MM-DD
        const gregDate = `${gregorian.gy}-${String(gregorian.gm).padStart(2, '0')}-${String(gregorian.gd).padStart(2, '0')}`;
        setGregorianDate(gregDate);

        // Notify parent with Gregorian date
        onChange(gregDate);
      } catch (error) {
        logger.error('Invalid Hijri date:', { error });
      }
    }
  };

  return (
    <fieldset className="form-group admin-date-field">
      {label && <legend>{label}</legend>}
      <div className="admin-date-pair">
        <div className="admin-date-calendar">
          <label htmlFor={`${fieldId}-gregorian`}>التاريخ الميلادي</label>
          <input id={`${fieldId}-gregorian`} type="date" lang="en-GB" value={gregorianDate} onChange={handleGregorianChange} className={className} />
          <small>اختر من التقويم أو أدخل التاريخ</small>
        </div>
        <div className="admin-date-calendar">
          <p className="admin-date-label">التاريخ الهجري</p>
          <div className="admin-date-parts">
            <label htmlFor={`${fieldId}-day`}>اليوم
              <input id={`${fieldId}-day`} type="number" min="1" max="30" value={hijriDay} onChange={e => handleHijriChange('day', e.target.value)} placeholder="يوم" className={className} />
            </label>
            <label htmlFor={`${fieldId}-month`}>الشهر
              <select id={`${fieldId}-month`} value={hijriMonth} onChange={e => handleHijriChange('month', e.target.value)} className={className}>
                <option value="">الشهر</option>
                {HIJRI_MONTHS.map(month => <option key={month.value} value={month.value}>{month.label}</option>)}
              </select>
            </label>
            <label htmlFor={`${fieldId}-year`}>السنة
              <input id={`${fieldId}-year`} type="number" min="1300" max="1500" value={hijriYear} onChange={e => handleHijriChange('year', e.target.value)} placeholder="سنة" className={className} />
            </label>
          </div>
        </div>
      </div>
    </fieldset>
  );
};
export default memo(HijriDateInput);
