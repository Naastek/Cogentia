import { useLayoutEffect, useState, type CSSProperties } from 'react';
import { overlayManager } from './OverlayManager';

export function useOverlayStack(mounted: boolean) {
  const [stackOffset, setStackOffset] = useState(0);

  useLayoutEffect(() => {
    if (!mounted) {
      setStackOffset(0);
      return undefined;
    }

    const layer = overlayManager.acquireStackLayer();
    setStackOffset(layer.offset);
    return () => {
      layer.release();
      setStackOffset(0);
    };
  }, [mounted]);

  return { '--overlay-stack-offset': `${stackOffset}` } as CSSProperties;
}
