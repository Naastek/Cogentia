import { PatternMainAside, PatternPanel, PatternRoot } from './shared';
import type { SettingsPagePatternProps } from './types';

export function SettingsPagePattern({ aside, header, navigation, sections, summary }: SettingsPagePatternProps) {
  return (
    <PatternRoot header={header} type="settings">
      <PatternMainAside
        aside={aside ? <PatternPanel>{aside}</PatternPanel> : undefined}
        main={
          <>
            {summary ? <PatternPanel>{summary}</PatternPanel> : null}
            <PatternPanel>
              <nav aria-label="设置导航">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {navigation.map((item) => (
                    <button
                      aria-pressed={item.current ? 'true' : 'false'}
                      className="ds-button"
                      key={item.key}
                      type="button"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </nav>
            </PatternPanel>
            <div style={{ display: 'grid', gap: '16px' }}>
              {sections.map((section) => (
                <PatternPanel key={section.key} title={section.title}>
                  {section.content}
                </PatternPanel>
              ))}
            </div>
          </>
        }
      />
    </PatternRoot>
  );
}
