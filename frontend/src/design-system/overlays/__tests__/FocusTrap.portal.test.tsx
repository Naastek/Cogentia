import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Modal } from '../Modal';
import { Popover } from '../Popover';

function PortalPopoverModal() {
  const [popoverOpen, setPopoverOpen] = useState(false);
  return <Modal open onOpenChange={() => undefined} title="父级模态框">
    <Popover ariaLabel="编辑器" onOpenChange={setPopoverOpen} open={popoverOpen} trigger={<button type="button">打开编辑器</button>}>
      <input aria-label="搜索来源" />
      <button type="button">完成</button>
    </Popover>
    <button type="button">模态框末尾操作</button>
  </Modal>;
}

async function openEditor() {
  const trigger = await screen.findByRole('button', { name: '打开编辑器' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const search = await screen.findByRole('textbox', { name: '搜索来源' });
  await waitFor(() => expect(search).toHaveFocus());
  return { search, trigger };
}

describe('FocusTrap portal ownership', () => {
  it('wraps forward Tab from a portaled editor back to the parent modal start', async () => {
    render(<PortalPopoverModal />);
    const { trigger } = await openEditor();
    const finish = screen.getByRole('button', { name: '完成' });
    finish.focus();

    expect(fireEvent.keyDown(finish, { key: 'Tab' })).toBe(false);
    expect(trigger).toHaveFocus();
  });

  it('wraps backward Tab from a portaled editor back to the parent modal end', async () => {
    render(<PortalPopoverModal />);
    const { search } = await openEditor();

    expect(fireEvent.keyDown(search, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(screen.getByRole('button', { name: '模态框末尾操作' })).toHaveFocus();
  });

  it('keeps Escape scoped to the portaled editor and restores its trigger focus', async () => {
    render(<PortalPopoverModal />);
    const { search, trigger } = await openEditor();

    fireEvent.keyDown(search, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑器' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: '父级模态框' })).toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('retains the existing boundary loop for modal DOM children', async () => {
    render(<Modal open onOpenChange={() => undefined} title="普通模态框">
      <button type="button">第一个操作</button>
      <button type="button">最后操作</button>
    </Modal>);
    const first = await screen.findByRole('button', { name: '第一个操作' });
    const last = screen.getByRole('button', { name: '最后操作' });
    last.focus();

    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false);
    expect(first).toHaveFocus();
  });
});
