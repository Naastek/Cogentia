type SessionBridgeAction = 'clear' | 'get' | 'set';

interface SessionBridgeRequest {
  action: SessionBridgeAction;
  id: number;
  token?: string;
}

interface SessionBridgeResponse {
  id: number;
  token?: string;
}

interface ExtendedSharedWorkerOptions extends WorkerOptions {
  extendedLifetime: true;
}

interface PendingRequest {
  resolve: (token: string | undefined) => void;
  timeoutId: number;
}

const SESSION_BRIDGE_TIMEOUT_MS = 1_000;
const SESSION_WORKER_NAME = 'cogentia-auth-session';
const SESSION_WORKER_TAB_ID_KEY = 'cogentia:volatile-session-tab-id';
const SESSION_WORKER_WINDOW_ID_KEY = '__cogentiaVolatileSessionTabId__';

type SessionBridgeWindow = Window & {
  [SESSION_WORKER_WINDOW_ID_KEY]?: string;
};

let worker: SharedWorker | undefined;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingRequest>();

function settlePendingRequests() {
  for (const request of pendingRequests.values()) {
    window.clearTimeout(request.timeoutId);
    request.resolve(undefined);
  }
  pendingRequests.clear();
}

function handleWorkerMessage(event: MessageEvent<SessionBridgeResponse>) {
  const response = event.data;
  if (!response || typeof response.id !== 'number') {
    return;
  }
  const pending = pendingRequests.get(response.id);
  if (!pending) {
    return;
  }
  window.clearTimeout(pending.timeoutId);
  pendingRequests.delete(response.id);
  pending.resolve(typeof response.token === 'string' && response.token ? response.token : undefined);
}

function handleWorkerError() {
  settlePendingRequests();
  worker = undefined;
}

function createTabId() {
  try {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Continue to a non-secret uniqueness fallback.
  }
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

function isReloadNavigation() {
  try {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return navigation?.type === 'reload';
  } catch {
    return false;
  }
}

function getSessionWorkerName() {
  const sessionWindow = window as SessionBridgeWindow;
  if (sessionWindow[SESSION_WORKER_WINDOW_ID_KEY]) {
    return `${SESSION_WORKER_NAME}:${sessionWindow[SESSION_WORKER_WINDOW_ID_KEY]}`;
  }

  let tabId: string;
  try {
    tabId = isReloadNavigation()
      ? window.sessionStorage.getItem(SESSION_WORKER_TAB_ID_KEY) ?? ''
      : '';
    if (!tabId) {
      tabId = createTabId();
      window.sessionStorage.setItem(SESSION_WORKER_TAB_ID_KEY, tabId);
    }
  } catch {
    tabId = createTabId();
  }

  sessionWindow[SESSION_WORKER_WINDOW_ID_KEY] = tabId;
  return `${SESSION_WORKER_NAME}:${tabId}`;
}

function getWorker() {
  if (worker) {
    return worker;
  }
  if (typeof SharedWorker === 'undefined') {
    return undefined;
  }

  try {
    const options: ExtendedSharedWorkerOptions = {
      extendedLifetime: true,
      name: getSessionWorkerName()
    };
    worker = new SharedWorker(`${import.meta.env.BASE_URL}auth-session-worker.js`, options);
    worker.port.onmessage = handleWorkerMessage;
    worker.port.onmessageerror = handleWorkerError;
    worker.port.start();
    worker.addEventListener('error', handleWorkerError);
    return worker;
  } catch {
    worker = undefined;
    return undefined;
  }
}

function sendRequest(action: SessionBridgeAction, token?: string) {
  const activeWorker = getWorker();
  if (!activeWorker) {
    return Promise.resolve<string | undefined>(undefined);
  }

  const id = nextRequestId++;
  const request: SessionBridgeRequest = { action, id, token };
  return new Promise<string | undefined>((resolve) => {
    const timeoutId = window.setTimeout(() => {
      pendingRequests.delete(id);
      resolve(undefined);
    }, SESSION_BRIDGE_TIMEOUT_MS);
    pendingRequests.set(id, { resolve, timeoutId });
    activeWorker.port.postMessage(request);
  });
}

export async function storeVolatileSessionToken(token: string) {
  await sendRequest('set', token);
}

export function restoreVolatileSessionToken() {
  return sendRequest('get');
}

export async function clearVolatileSessionToken() {
  await sendRequest('clear');
}
