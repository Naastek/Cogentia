import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type PortalProps = {
  children: ReactNode;
  container?: HTMLElement | null;
};

export function Portal({ children, container }: PortalProps) {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setTarget(container ?? document.body);
  }, [container]);

  if (typeof document === 'undefined') {
    return <>{children}</>;
  }

  if (!target) {
    return null;
  }

  return createPortal(children, target);
}
