import {
  normalizedQuantityValue,
  ownerOptionsWithCurrentValue,
  ownerSelectValue,
  type OwnerSelectOption
} from './SalesUnitFormControlHelpers';
import './SalesUnitFormControls.css';

export function OwnerSelect({
  ariaLabel = '负责人',
  disabled,
  includeEmpty = false,
  options,
  value,
  onChange
}: {
  ariaLabel?: string;
  disabled?: boolean;
  includeEmpty?: boolean;
  options: OwnerSelectOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select aria-label={ariaLabel} className="ds-select" disabled={disabled} value={ownerSelectValue(options, value)} onChange={(event) => onChange(event.target.value)}>
      {includeEmpty ? <option value="">未选择</option> : null}
      {ownerOptionsWithCurrentValue(options, value).map((owner) => (
        <option key={owner.id} value={owner.id}>
          {owner.label}
        </option>
      ))}
    </select>
  );
}

export function QuantityStepper({
  value,
  min = 1,
  onChange
}: {
  value: string;
  min?: number;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ds-quantity-stepper">
      <input
        aria-label="件数"
        className="ds-input"
        inputMode="numeric"
        min={String(min)}
        onChange={(event) => onChange(normalizedQuantityValue(event.target.value, min))}
        step="1"
        type="number"
        value={value}
      />
    </div>
  );
}
