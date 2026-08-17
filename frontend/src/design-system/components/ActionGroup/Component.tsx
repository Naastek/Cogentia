import type { ActionGroupProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function ActionGroup({ align = 'end', className, ...props }: ActionGroupProps) {
  return (
    <div
      className={classNames('ds-action-group', align === 'start' && 'ds-action-group--start', className)}
      {...props}
    />
  );
}
