import { useEffect } from 'react';

export const unsavedChangesWarningMessage = '当前页面有未保存改动，离开后这些内容将丢失。';

export function useUnsavedChangesWarning(enabled: boolean, message = unsavedChangesWarningMessage) {
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = message;
      return message;
    }

    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload);
    };
  }, [enabled, message]);
}
