# Retail Business OS API Contract

This folder defines the frontend-backend contract used by the real backend integration.

- `openapi.yaml` is the source contract for the backend APIs.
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

- Services call the configured backend API.
- No real third-party APIs are connected.
- No secrets are required.
- Backend implementation is provided by the Express + PostgreSQL service.
