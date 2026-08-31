import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { requestLogging } from './requestLogging.js';

describe('requestLogging', () => {
  it('logs only allow-listed completion metadata for a matched route', async () => {
    const records: Array<Record<string, unknown>> = [];
    const app = express();
    app.use((request, response, next) => {
      response.locals.requestId = request.header('x-request-id');
      next();
    });
    app.use(requestLogging({ logger: { info: (record) => records.push(record) }, now: (() => {
      let value = 100;
      return () => (value += 25);
    })() }));
    app.get('/api/orders/:orderId', (_request, response) => response.status(201).json({ ok: true }));

    await request(app)
      .get('/api/orders/customer@example.com?token=do-not-log')
      .set('authorization', 'Bearer do-not-log')
      .set('cookie', 'session=do-not-log')
      .set('x-request-id', 'req-550e8400-e29b-41d4-a716-446655440000')
      .expect(201);

    expect(records).toEqual([{
      event: 'http_request_completed',
      requestId: 'req-550e8400-e29b-41d4-a716-446655440000',
      method: 'GET',
      route: '/api/orders/:orderId',
      statusCode: 201,
      durationMs: 25
    }]);
    expect(JSON.stringify(records)).not.toContain('do-not-log');
    expect(JSON.stringify(records)).not.toContain('customer@example.com');
  });

  it('fails closed for an untrusted request id and unmatched path', async () => {
    const records: Array<Record<string, unknown>> = [];
    const app = express();
    app.use((request, response, next) => {
      response.locals.requestId = request.header('x-request-id');
      next();
    });
    app.use(requestLogging({ logger: { info: (record) => records.push(record) }, now: () => 10 }));
    app.use((_request, response) => response.status(500).end());

    await request(app)
      .get('/missing/person@example.com?authorization=do-not-log')
      .set('x-request-id', 'eyJhbGciOiJIUzI1Ni.do-not-log.signature')
      .expect(500);

    expect(records).toEqual([{
      event: 'http_request_completed',
      requestId: 'unavailable',
      method: 'GET',
      route: 'unmatched',
      statusCode: 500,
      durationMs: 0,
      error: { kind: 'server_error' }
    }]);
    expect(JSON.stringify(records)).not.toContain('do-not-log');
    expect(JSON.stringify(records)).not.toContain('person@example.com');
  });
});
