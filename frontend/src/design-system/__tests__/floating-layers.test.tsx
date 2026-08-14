import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { DropdownMenu } from '../overlays/DropdownMenu';
import { FloatingLayer } from '../overlays/FloatingLayer';
import { Popover } from '../overlays/Popover';
import { Tooltip } from '../overlays/Tooltip';

function MenuHarness() {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu onOpenChange={setOpen} open={open} trigger={<button type="button">更多操作</button>}>
      <button role="menuitem" type="button">编辑</button>
      <button role="menuitem" type="button">归档</button>
      <button role="menuitem" type="button">删除</button>
    </DropdownMenu>
  );
}

function PopoverHarness() {
  const [open, setOpen] = useState(false);
  return (
    <Popover ariaLabel="报价说明" onOpenChange={setOpen} open={open} trigger={<button type="button">查看说明</button>}>
      <button type="button">浮层中的操作</button>
    </Popover>
  );
}

function PopoverFocusHarness() {
  const [open, setOpen] = useState(false);
  const initialFocusRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={returnFocusRef} type="button">返回到这里</button>
      <Popover
        ariaLabel="键盘报价说明"
        initialFocusRef={initialFocusRef}
        onOpenChange={setOpen}
        open={open}
        returnFocusRef={returnFocusRef}
        trigger={<button type="button">用键盘打开说明</button>}
      >
        <button type="button">次要操作</button>
        <button ref={initialFocusRef} type="button">首选操作</button>
      </Popover>
    </>
  );
}

function PopoverHoverHarness() {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      ariaLabel="悬停字段说明"
      onOpenChange={setOpen}
      open={open}
      trigger={<button onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} type="button">悬停查看说明</button>}
    >
      <button type="button">悬停浮层操作</button>
    </Popover>
  );
}

function TooltipHarness() {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip onOpenChange={setOpen} open={open} trigger={<button type="button">利润说明</button>}>
      利润按照未税金额计算
    </Tooltip>
  );
}

function PositionedLayerHarness() {
  const [open, setOpen] = useState(true);
  const anchorRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchorRef} type="button">锚点</button>
      <FloatingLayer anchorRef={anchorRef} onOpenChange={setOpen} open={open} placement="bottom-start">
        位置内容
      </FloatingLayer>
    </>
  );
}

function ExternalAnchorMenuHarness() {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button onClick={() => setOpen(true)} ref={anchorRef} type="button">打开行操作</button>
      {open ? (
        <DropdownMenu anchorRef={anchorRef} ariaLabel="行操作选单" onOpenChange={setOpen} open>
          <button role="menuitem" type="button">查看</button>
        </DropdownMenu>
      ) : null}
    </>
  );
}

function PointerAnchoredMenuHarness() {
  const anchorRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchorRef} type="button">行</button>
      <DropdownMenu anchorPoint={{ x: 40, y: 50 }} anchorRef={anchorRef} ariaLabel="鼠标位置选单" open>
        <button role="menuitem" type="button">查看</button>
      </DropdownMenu>
    </>
  );
}

describe('design-system floating layers', () => {
  it('gives dropdown menus a controlled trigger and complete roving menu keyboard behavior', async () => {
    render(<MenuHarness />);

    const trigger = screen.getByRole('button', { name: '更多操作' });
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(menu).toHaveClass('ds-floating-layer');
    expect(menu).toHaveAttribute('data-placement', 'bottom-start');

    await waitFor(() => expect(screen.getByRole('menuitem', { name: '编辑' })).toHaveFocus());
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: '归档' })).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'End' });
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(screen.getByRole('menuitem', { name: '编辑' })).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'Escape' });

    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes floating content from an outside pointer and Escape without trapping popover focus', () => {
    render(<PopoverHarness />);

    const trigger = screen.getByRole('button', { name: '查看说明' });
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '报价说明' });
    const action = screen.getByRole('button', { name: '浮层中的操作' });
    expect(trigger).toHaveAttribute('aria-controls', dialog.id);
    action.focus();
    expect(action).toHaveFocus();

    fireEvent.mouseDown(document.body);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('moves keyboard focus into a popover dialog and restores its declared target on Escape', async () => {
    render(<PopoverFocusHarness />);

    const trigger = screen.getByRole('button', { name: '用键盘打开说明' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });

    const dialog = screen.getByRole('dialog', { name: '键盘报价说明' });
    expect(dialog).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(screen.getByRole('button', { name: '首选操作' })).toHaveFocus());

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.getByRole('button', { name: '返回到这里' })).toHaveFocus());
  });

  it('does not steal focus when a popover opens as a pointer preview', async () => {
    render(<PopoverHoverHarness />);

    const trigger = screen.getByRole('button', { name: '悬停查看说明' });
    expect(document.body).toHaveFocus();
    fireEvent.mouseEnter(trigger);

    expect(await screen.findByRole('dialog', { name: '悬停字段说明' })).toBeInTheDocument();
    expect(document.body).toHaveFocus();
    expect(screen.getByRole('button', { name: '悬停浮层操作' })).not.toHaveFocus();

    fireEvent.mouseLeave(trigger);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '悬停字段说明' })).not.toBeInTheDocument());
    expect(document.body).toHaveFocus();
  });

  it('keeps tooltip display controlled and uses the tooltip role and trigger association', () => {
    render(<TooltipHarness />);

    const trigger = screen.getByRole('button', { name: '利润说明' });
    fireEvent.mouseEnter(trigger);
    const tooltip = screen.getByRole('tooltip');
    expect(trigger).toHaveAttribute('aria-describedby', tooltip.id);
    expect(tooltip).toHaveClass('ds-floating-layer');
    fireEvent.mouseLeave(trigger);
    expect(trigger).not.toHaveAttribute('aria-describedby');
  });

  it('supports an externally owned trigger without rendering a duplicate trigger', async () => {
    render(<ExternalAnchorMenuHarness />);

    const trigger = screen.getByRole('button', { name: '打开行操作' });
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: '行操作选单' });
    expect(trigger).toHaveAttribute('aria-controls', menu.id);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '查看' })).toHaveFocus());
  });

  it('positions contextual menus from the pointer while retaining a focus-return anchor', async () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('ds-floating-layer')
        ? new DOMRect(0, 0, 120, 80)
        : new DOMRect(300, 300, 200, 40);
    });

    try {
      render(<PointerAnchoredMenuHarness />);
      const menu = screen.getByRole('menu', { name: '鼠标位置选单' });
      await waitFor(() => expect(menu.style.left).toBe('40px'));
      expect(menu.style.top).toBe('58px');
    } finally {
      rectSpy.mockRestore();
    }
  });

  it('flips, clamps, and repositions layers from viewport changes', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(220);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(200);
    const rect = (top: number, left: number, width: number, height: number): DOMRect => ({
      bottom: top + height,
      height,
      left,
      right: left + width,
      toJSON: () => undefined,
      top,
      width,
      x: left,
      y: top
    });
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('ds-floating-layer') ? rect(0, 0, 100, 80) : rect(190, 180, 40, 20);
    });

    try {
      render(<PositionedLayerHarness />);
      const layer = screen.getByText('位置内容').closest('.ds-floating-layer') as HTMLElement;
      fireEvent.resize(window);
      expect(layer).toHaveAttribute('data-placement', 'top-start');
      expect(layer.style.left).toBe('92px');
      expect(layer.style.top).toBe('102px');
      expect(layer.style.position).toBe('fixed');
    } finally {
      rectSpy.mockRestore();
      vi.restoreAllMocks();
    }
  });
});
