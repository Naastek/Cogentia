import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FormField } from '@ds';
import { OwnerSelect, QuantityStepper } from './Component';

describe('sales unit form field associations', () => {
  it('connects owner help and errors to the actual select trigger', () => {
    render(<FormField label="维护负责人" hint="由产品负责人维护" error="请选择负责人"><OwnerSelect options={[]} value="" onChange={() => undefined} /></FormField>);
    const control = screen.getByLabelText('维护负责人', { selector: 'button' });
    expect(control).toHaveAccessibleDescription('由产品负责人维护 请选择负责人');
    expect(control).toHaveAccessibleErrorMessage('请选择负责人');
  });

  it('uses the owning quantity label and preserves minimum normalization', () => {
    const onChange = vi.fn();
    render(<FormField label="组成数量" hint="至少一件" error="请填写件数"><QuantityStepper value="1" onChange={onChange} /></FormField>);
    const input = screen.getByRole('spinbutton', { name: '组成数量' });
    expect(input).toHaveAccessibleDescription('至少一件 请填写件数');
    expect(input).toHaveAccessibleErrorMessage('请填写件数');
    fireEvent.change(input, { target: { value: '0' } });
    expect(onChange).toHaveBeenCalledWith('1');
  });
});
