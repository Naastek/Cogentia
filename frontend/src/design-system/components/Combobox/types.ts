import type { AriaAttributes } from 'react';

export type ComboboxOption = {
  label?: string;
  value: string;
};

export interface ComboboxProps extends Pick<AriaAttributes, 'aria-describedby' | 'aria-errormessage' | 'aria-invalid'> {
  id?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  name?: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  value: string;
}
