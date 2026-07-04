class OverlayManager {
  private scrollLockCount = 0;
  private previousOverflow = '';
  private activeStackLayers = 0;
  private nextStackLayer = 0;
  private readonly stackStep = 40;

  acquireScrollLock() {
    if (typeof document === 'undefined') {
      return () => undefined;
    }

    this.scrollLockCount += 1;
    if (this.scrollLockCount === 1) {
      this.previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }

    let released = false;
    return () => {
      if (released || typeof document === 'undefined') {
        return;
      }
      released = true;
      this.scrollLockCount = Math.max(0, this.scrollLockCount - 1);
      if (this.scrollLockCount === 0) {
        document.body.style.overflow = this.previousOverflow;
        this.previousOverflow = '';
      }
    };
  }

  acquireStackLayer() {
    const offset = this.nextStackLayer * this.stackStep;
    this.nextStackLayer += 1;
    this.activeStackLayers += 1;

    let released = false;
    return {
      offset,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        this.activeStackLayers = Math.max(0, this.activeStackLayers - 1);
        if (this.activeStackLayers === 0) {
          this.nextStackLayer = 0;
        }
      }
    };
  }
}

export const overlayManager = new OverlayManager();
