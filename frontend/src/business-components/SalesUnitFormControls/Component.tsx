import { Input, Select } from '@ds';
import type { AriaAttributes } from 'react';

import {
  normalizedQuantityValue,
  ownerOptionsWithCurrentValue,
  ownerSelectValue,
  type OwnerSelectOption
} from './helpers';
import './styles.css';

type FieldAssociationProps = Pick<AriaAttributes, 'aria-describedby' | 'aria-errormessage' | 'aria-invalid'> & { id?: string };

export function OwnerSelect({
  ariaLabel = '维护负责人',
  disabled,
  includeEmpty = false,
  options,
  value,
  onChange,
  ...fieldAssociation
}: FieldAssociationProps & {
  ariaLabel?: string;
  disabled?: boolean;
  includeEmpty?: boolean;
  options: OwnerSelectOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const ownerOptions = ownerOptionsWithCurrentValue(options, value);

  return (
    <Select
      {...fieldAssociation}
      ariaLabel={ariaLabel}
      disabled={disabled}
      onValueChange={onChange}
      options={[
        ...(includeEmpty ? [{ label: '未选择', value: '' }] : []),
        ...ownerOptions.map((owner) => ({ label: owner.label, value: owner.id }))
      ]}
      value={ownerSelectValue(ownerOptions, value)}
    />
  );
}

export function QuantityStepper({
  value,
  min = 1,
  onChange,
  ...fieldAssociation
}: FieldAssociationProps & {
  value: string;
  min?: number;
  onChange: (value: string) => void;
}) {
  return (
    <div className="sales-unit-form-controls__quantity-stepper">
      <Input
        id={fieldAssociation.id}
        aria-describedby={fieldAssociation['aria-describedby']}
        aria-errormessage={fieldAssociation['aria-errormessage']}
        aria-invalid={fieldAssociation['aria-invalid']}
        aria-label={fieldAssociation.id ? undefined : '件数'}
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
