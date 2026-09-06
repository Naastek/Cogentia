import { createRef } from 'react';
import { render } from '@testing-library/react';
import { Check, CheckCircle2, ChevronDown, LoaderCircle, MoreHorizontal, Plus, Star, X } from './index';

describe('Design System icon wrappers', () => {
  it('keeps simple control symbols unboxed with the bold glyph variant', () => {
    const { container } = render(<><Check /><ChevronDown /><Plus /><X /><MoreHorizontal /></>);
    container.querySelectorAll('svg').forEach((icon) => expect(icon).toHaveAttribute('data-ds-icon-weight', 'bold'));
  });
  it('renders a filled decorative SVG with stable markers and ordinary SVG props', () => {
    const ref = createRef<SVGSVGElement>();
    const { container } = render(<CheckCircle2 className="test-icon" ref={ref} size={20} strokeWidth={1.8} />);
    const icon = container.querySelector('svg');

    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon).toHaveAttribute('class', 'test-icon');
    expect(icon).toHaveAttribute('data-ds-icon', 'CheckCircle2');
    expect(icon).toHaveAttribute('data-icon', 'CheckCircle2');
    expect(icon).toHaveAttribute('data-ds-icon-weight', 'fill');
    expect(icon).toHaveAttribute('height', '20');
    expect(icon).toHaveAttribute('width', '20');
    expect(ref.current).toBe(icon);
  });

  it('keeps explicitly named icons exposed to assistive technology', () => {
    const { container } = render(<LoaderCircle aria-label="正在加载" className="spinner" title="正在加载" />);
    const icon = container.querySelector('svg');

    expect(icon).not.toHaveAttribute('aria-hidden');
    expect(icon).toHaveAttribute('role', 'img');
    expect(icon).toHaveAttribute('aria-label', '正在加载');
    expect(icon).toHaveAttribute('class', 'spinner');
  });

  it('uses a bold open star for fill none and retains a filled selected star', () => {
    const { container, rerender } = render(<Star fill="none" />);
    const unpinned = container.querySelector('svg');

    expect(unpinned).toHaveAttribute('data-ds-icon-weight', 'bold');
    expect(unpinned).not.toHaveAttribute('fill', 'none');

    rerender(<Star fill="currentColor" />);
    const pinned = container.querySelector('svg');
    expect(pinned).toHaveAttribute('data-ds-icon-weight', 'fill');
    expect(pinned).toHaveAttribute('fill', 'currentColor');
  });
});
