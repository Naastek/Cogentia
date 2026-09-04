import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '../../primitives';
import type { DisclosureProps } from './types';
import './Disclosure.css';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Disclosure({ title, children, defaultOpen = false, className }: DisclosureProps) {
  const contentId = useId();
  const triggerId = `${contentId}-trigger`;
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className={classNames('ds-disclosure', className)}>
      <Button
        aria-controls={contentId}
        aria-expanded={open}
        className="ds-disclosure__trigger"
        id={triggerId}
        onClick={() => setOpen((current) => !current)}
        trailingIcon={<ChevronDown aria-hidden className="ds-disclosure__chevron" data-open={open || undefined} size={16} />}
        variant="ghost"
      >
        {title}
      </Button>
      <div
        aria-labelledby={triggerId}
        className="ds-disclosure__content ds-scrollarea"
        hidden={!open}
        id={contentId}
        role="region"
      >
        {open ? children : null}
      </div>
    </section>
  );
}
