import type { InputHTMLAttributes, ReactNode } from 'react';

export type InputType =
  | 'button'
  | 'checkbox'
  | 'color'
  | 'email'
  | 'file'
  | 'hidden'
  | 'image'
  | 'number'
  | 'password'
  | 'radio'
  | 'range'
  | 'reset'
  | 'search'
  | 'submit'
  | 'tel'
  | 'text'
  | 'url';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  leadingAdornment?: ReactNode;
  trailingAdornment?: ReactNode;
  type?: InputType;
}
