# Cogentia API Contract

This folder documents the maintained frontend-backend contract.

- `openapi.yaml` is a maintained contract subset for stable integration surfaces. It is not yet an
  exhaustive inventory of every internal endpoint.
- Runtime route composition lives in `backend/src/app.ts`.
- Authorization, masking, transaction and concurrency behavior is additionally specified by
  backend tests and workflow/repository interfaces.
- Frontend services live under `frontend/src/api/services`.
- All frontend service calls return the normalized envelope:

```ts
type ApiResponse<T> = {
  data: T;
  meta?: {
    page?: number;
    pageSize?: number;
    total?: number;
    requestId?: string;
  };
};
```

Current implementation notes:

- Services call the configured Express + PostgreSQL backend.
- Authentication uses the in-memory frontend token client and normalized `ApiResponse<T>` envelopes.
- `GET /api/capabilities` exposes `futureWriteApis` and `integrationWrites`; UI write availability
  must follow that response, while the backend remains authoritative.
- Platform connectors currently expose capability metadata, non-secret drafts, encrypted credential
  writes and manual authorization steps. Real third-party synchronization Adapters are not connected.
- Credential endpoints require `integration.credentials.manage`, never return plaintext, and require
  `INTEGRATION_CREDENTIALS_KEY` when integration writes are enabled in production.

When adding or changing a stable endpoint:

1. Update the runtime route, permission gate and response sanitization.
2. Add focused backend tests for success, authorization and sensitive-field behavior.
3. Update the matching frontend service and tests.
4. Update `openapi.yaml` when the endpoint belongs to the maintained contract subset.
5. Run `bash scripts/check-all.sh`.

Current architecture and dependency direction are documented in
[`../architecture.md`](../architecture.md).
