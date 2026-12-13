import React, { useId } from 'react';

const ArabicSelect = ({ label, value, onChange, options, placeholder = 'اختر...', name, id }) => {
  const generatedId = useId();
  const fieldId = id || generatedId;
  const hasValue = value !== undefined && value !== null && value !== '';
  const knownValue = options.some(option => String(option.value) === String(value));
  return (
    <div className="form-group arabic-select-container">
      <label className="form-label" htmlFor={fieldId}>{label}</label>
      <select id={fieldId} name={name} className="form-input enhanced-dropdown" value={value ?? ''} onChange={onChange}>
        <option value="">{placeholder}</option>
        {hasValue && !knownValue && <option value={value}>{value}</option>}
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
};
export default ArabicSelect;
