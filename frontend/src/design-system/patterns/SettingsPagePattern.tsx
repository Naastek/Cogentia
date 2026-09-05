import { PatternMainAside, PatternPanel, PatternRoot } from './shared';
import { Button } from '../primitives';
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
                <div className="ds-page-pattern__navigation">
                  {navigation.map((item) => (
                    <Button
                      aria-pressed={item.current ? 'true' : 'false'}
                      key={item.key}
                      onClick={item.onSelect}
                      type="button"
                      variant={item.current ? 'primary' : 'secondary'}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
              </nav>
            </PatternPanel>
            <div className="ds-page-pattern__stack">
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
