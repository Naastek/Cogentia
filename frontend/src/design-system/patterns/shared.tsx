import type { ReactNode } from 'react';
import { PageHeader } from '../layout/PageHeader';
import type { PageHeaderProps } from '../layout/PageHeader';
import type { PagePatternType } from './types';

export function PatternRoot({
  children,
  header,
  type
}: {
  children: ReactNode;
  header: PageHeaderProps;
  type: PagePatternType;
}) {
  return (
    <section className="ds-page-pattern" data-page-pattern={type} data-testid="page-pattern">
      <PageHeader {...header} />
      {children}
    </section>
  );
}

export function PatternPanel({ children, title, description }: { children: ReactNode; title?: string; description?: string }) {
  return (
    <section className="ds-panel ds-page-pattern__panel">
      {title ? <h2 style={{ margin: '0 0 8px' }}>{title}</h2> : null}
      {description ? <p style={{ color: 'var(--color-text-secondary)', margin: title ? '0 0 12px' : '0 0 12px' }}>{description}</p> : null}
      {children}
    </section>
  );
}

export function PatternMainAside({ aside, main }: { aside?: ReactNode; main: ReactNode }) {
  if (!aside) {
    return <div className="ds-page-pattern__stack">{main}</div>;
  }

  return (
    <div className="ds-page-pattern__main-aside">
      <div className="ds-page-pattern__stack">{main}</div>
      <aside className="ds-page-pattern__stack">{aside}</aside>
    </div>
  );
}

export function PatternSectionList({ sections }: { sections: Array<{ key: string; title: string; content: ReactNode; description?: string }> }) {
  return (
    <div className="ds-page-pattern__stack">
      {sections.map((section) => (
        <PatternPanel description={section.description} key={section.key} title={section.title}>
          {section.content}
        </PatternPanel>
      ))}
    </div>
  );
}
