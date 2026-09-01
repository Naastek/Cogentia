import type { TextareaHTMLAttributes } from 'react';

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Textarea({ className, ...textareaProps }: TextareaProps) {
  return <textarea className={classNames('ds-input', className)} {...textareaProps} />;
}
