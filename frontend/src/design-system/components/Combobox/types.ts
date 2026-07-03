export type ComboboxOption = {
  label?: string;
  value: string;
};

export interface ComboboxProps {
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  name?: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  value: string;
}
