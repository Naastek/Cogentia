import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { beforeAppNavigationEvent, useNavigationGuard, type PendingNavigation } from './useNavigationGuard';

function Page({ enabled, onBlocked }: { enabled: boolean; onBlocked: (navigation: PendingNavigation) => void }) {
  useNavigationGuard(enabled, onBlocked);
  return null;
}

describe('useNavigationGuard', () => {
  it('blocks only while enabled and releases its listener on unmount', () => {
    const onBlocked = vi.fn();
    const navigation = { proceed: vi.fn(), cancel: vi.fn(), canCancel: true };
    const dispatch = () => window.dispatchEvent(new CustomEvent(beforeAppNavigationEvent, { cancelable: true, detail: navigation }));
    const page = render(<Page enabled={false} onBlocked={onBlocked} />);
    expect(dispatch()).toBe(true);
    page.rerender(<Page enabled onBlocked={onBlocked} />);
    expect(dispatch()).toBe(false);
    expect(onBlocked).toHaveBeenCalledWith(navigation);
    page.rerender(<Page enabled={false} onBlocked={onBlocked} />);
    expect(dispatch()).toBe(true);
    page.rerender(<Page enabled onBlocked={onBlocked} />);
    page.unmount();
    expect(dispatch()).toBe(true);
  });
});
