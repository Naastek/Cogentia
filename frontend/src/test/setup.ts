import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach } from 'vitest';

const originalFetch = globalThis.fetch?.bind(globalThis);
const blockedBackendUrlPattern = /^https?:\/\/(?:127\.0\.0\.1|localhost):8787\/api(?:\/|$)/;

const blockedTestFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  if (blockedBackendUrlPattern.test(url)) {
    throw new Error(`Blocked unmocked test fetch to live backend: ${url}`);
  }
  if (!originalFetch) {
    throw new Error(`Blocked unmocked test fetch because no native fetch is available: ${url}`);
  }
  return originalFetch(input, init);
};

globalThis.fetch = blockedTestFetch;

beforeEach(() => {
  globalThis.fetch = blockedTestFetch;
});

afterEach(() => {
  globalThis.fetch = blockedTestFetch;
});
