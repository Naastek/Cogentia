import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const backendRequire = createRequire(new URL('../backend/package.json', import.meta.url));
const { fetchToken } = await import(pathToFileURL(backendRequire.resolve('@modelcontextprotocol/sdk/client/auth.js')));

// Synthetic credentials only; fetch is intercepted and no network request is made.
for (const matchingIssuer of [false, true]) {
  test(`MCP OAuth ${matchingIssuer ? 'allows the bound issuer' : 'rejects a different issuer before sending credentials'} (GHSA-6qxp-vccf-f47h)`, async () => {
    const issuer = 'https://trusted.example';
    const provider = {
      clientMetadata: {},
      clientInformation: () => ({ client_id: 'synthetic-client', client_secret: 'synthetic-secret', issuer }),
      prepareTokenRequest: () => new URLSearchParams({ grant_type: 'client_credentials' })
    };
    const requests = [];
    const fetchFn = async (url, options) => {
      requests.push({ url: String(url), options });
      return Response.json({ access_token: 'synthetic-token', token_type: 'Bearer' });
    };
    const request = fetchToken(provider, matchingIssuer ? issuer : 'https://untrusted.example', { fetchFn });
    if (matchingIssuer) {
      assert.equal((await request).access_token, 'synthetic-token');
      assert.equal(requests.length, 1);
      assert.equal(new URL(requests[0].url).origin, issuer);
    } else {
      await assert.rejects(request, /issuer|authorization server/i);
      assert.equal(requests.length, 0);
    }
  });
}
