import type { ImportWizardProps } from './types';

const steps = ['选择平台', '下载模板', '校验匹配', '异常处理', '保存记录'];

export function ImportWizard({ templates, mappingSchema }: ImportWizardProps) {
  return (
    <section className="bc-placeholder">
      <strong>导入向导</strong>
      <div className="ds-filter-bar__chips">
        {steps.map((step) => (
          <span className="ds-chip" key={step}>
            {step}
          </span>
        ))}
      </div>
      <span className="ds-value ds-value--muted">
        提供 {templates.length} 个导入模板 · 需核对 {mappingSchema.length} 个字段
      </span>
    </section>
  );
}
