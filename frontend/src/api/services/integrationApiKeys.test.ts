import { describe, expect, it } from 'vitest';
import { configureApiClient } from '../client';
import { buildIntegrationMcpConfiguration, integrationMcpEndpoint } from './integrationApiKeys';

describe('integration MCP configuration', () => {
  const endpoint = 'https://example.test/cogentia/api/external/v1/mcp';

  it('copies a usable remote configuration including the supplied credential', () => {
    const secret = 'cog_sk_test_"quoted"\\credential';
    const configuration = JSON.parse(buildIntegrationMcpConfiguration({ endpoint, secret }));
    expect(configuration).toEqual({ mcpServers: { cogentia: {
      type: 'http', url: endpoint, headers: { Authorization: `Bearer ${secret}` }
    } } });
  });

  it('uses an explicit placeholder when the one-time credential is unavailable', () => {
    const configuration = JSON.parse(buildIntegrationMcpConfiguration({ endpoint }));
    expect(configuration.mcpServers.cogentia.headers.Authorization).toBe('Bearer <API_KEY>');
  });

  it('preserves the configured reverse-proxy base path', () => {
    configureApiClient({ baseUrl: '/cogentia/api' });
    try {
      expect(integrationMcpEndpoint('https://example.test')).toBe(endpoint);
    } finally {
      configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    }
  });
});
