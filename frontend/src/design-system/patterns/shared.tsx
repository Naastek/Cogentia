import type { CSSProperties, ReactNode } from 'react';
import { PageHeader } from '../layout/PageHeader';
import type { PageHeaderProps } from '../layout/PageHeader';
import type { PagePatternType } from './types';

const stackStyle: CSSProperties = {
  display: 'grid',
  gap: '16px'
};

const twoColumnStyle: CSSProperties = {
  display: 'grid',
  gap: '16px',
  gridTemplateColumns: 'minmax(0, 1fr) minmax(240px, 320px)'
};

const panelStyle: CSSProperties = {
  padding: '16px'
};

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
    <section data-page-pattern={type} data-testid="page-pattern" style={stackStyle}>
      <PageHeader {...header} />
      {children}
    </section>
  );
}

export function PatternPanel({ children, title, description }: { children: ReactNode; title?: string; description?: string }) {
  return (
    <section className="ds-panel" style={panelStyle}>
      {title ? <h2 style={{ margin: '0 0 8px' }}>{title}</h2> : null}
      {description ? <p style={{ color: 'var(--color-text-secondary)', margin: title ? '0 0 12px' : '0 0 12px' }}>{description}</p> : null}
      {children}
    </section>
  );
}

export function PatternMainAside({ aside, main }: { aside?: ReactNode; main: ReactNode }) {
  if (!aside) {
    return <div style={stackStyle}>{main}</div>;
  }

  return (
    <div style={twoColumnStyle}>
      <div style={stackStyle}>{main}</div>
      <aside style={stackStyle}>{aside}</aside>
    </div>
  );
}

export function PatternSectionList({ sections }: { sections: Array<{ key: string; title: string; content: ReactNode; description?: string }> }) {
  return (
    <div style={stackStyle}>
      {sections.map((section) => (
        <PatternPanel description={section.description} key={section.key} title={section.title}>
          {section.content}
        </PatternPanel>
      ))}
    </div>
  );
}
