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
        {templates.length} 个模板 · {mappingSchema.length} 个映射字段
      </span>
    </section>
  );
}
