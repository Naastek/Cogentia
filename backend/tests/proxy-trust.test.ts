import { createRequire } from 'node:module';
import express, { type Request } from 'express';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const sdkRequire = createRequire(require.resolve('@modelcontextprotocol/sdk/server/index.js'));
const sdkExpress = sdkRequire('express') as typeof express;

// Exercise Express's real request getters, including the SDK's own dependency tree.
function clientIdentity(factory: typeof express, trust: string[], remoteAddress: string, forwarded: string) {
  const app = factory();
  app.set('trust proxy', trust);
  const request = Object.assign(Object.create(app.request) as Request, {
    app,
    socket: { remoteAddress },
    headers: { 'x-forwarded-for': forwarded }
  });
  return { ip: request.ip, ips: request.ips };
}

describe.each([['application', express], ['MCP SDK', sdkExpress]] as const)('%s proxy trust', (_name, factory) => {
  it.each([
    ['::ffff:10.0.0.0/8'],
    ['::/1'],
    ['::ffff:10.0.0.0/8', 'loopback'],
    ['::/1', 'loopback']
  ])('rejects forged forwarding through unsafe IPv6 subnet %j', (...trust) => {
    // GHSA-jqcg-44mw-7w3h: these IPv6 ranges must not match a plain IPv4 peer.
    expect(clientIdentity(factory, trust, '203.0.113.10', '198.51.100.99'))
      .toEqual({ ip: '203.0.113.10', ips: [] });
  });

  it.each(['10.0.0.0/8', '::ffff:10.0.0.0/104'])('preserves legitimate forwarding for %s', subnet => {
    for (const peer of ['10.1.2.3', '::ffff:10.1.2.3']) {
      expect(clientIdentity(factory, [subnet], peer, '198.51.100.99'))
        .toEqual({ ip: '198.51.100.99', ips: ['198.51.100.99'] });
    }
    expect(clientIdentity(factory, [subnet], '203.0.113.10', '198.51.100.99'))
      .toEqual({ ip: '203.0.113.10', ips: [] });
  });

  it('preserves application aliases and stops at the nearest untrusted hop', () => {
    const trust = ['loopback', 'linklocal', 'uniquelocal'];
    expect(clientIdentity(factory, trust, '203.0.113.10', '198.51.100.99'))
      .toEqual({ ip: '203.0.113.10', ips: [] });
    for (const peer of ['127.0.0.1', '::1', '::ffff:10.1.2.3']) {
      expect(clientIdentity(factory, trust, peer, '198.51.100.99, 203.0.113.10, 10.2.3.4'))
        .toEqual({ ip: '203.0.113.10', ips: ['203.0.113.10', '10.2.3.4'] });
    }
  });
});
