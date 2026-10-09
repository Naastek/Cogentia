# Cogentia API Contract

This folder documents the maintained frontend-backend contract.

- `openapi.yaml` is a maintained contract subset for stable integration surfaces. It is not yet an
  exhaustive inventory of every internal endpoint.
- Runtime route composition lives in `backend/src/app.ts`.
- Authorization, masking, transaction and concurrency behavior is additionally specified by
  backend tests and workflow/repository interfaces.
- Frontend services live under `frontend/src/api/services`.
- [`mcp.md`](mcp.md) documents the stateless MCP endpoint, all 12 legacy operation mappings,
  and the additional outbound/inventory tools. Legacy external HTTP read URLs return 410;
  scheduled clients must migrate their transport. Existing valid machine credentials remain usable.
  MCP retains shared scopes, masking, pagination, data revisions and audit history. Internal frontend
  HTTP APIs and credential-management endpoints remain available. Connection verification uses MCP calls only.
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
  writes and manual authorization steps. General platform synchronization Adapters are not connected. Dedicated Feishu assessment, supply-chain and sales-approval workflows have separate adapters and configuration; their live access must be verified independently.
- Platform-connector credential endpoints require `integration.credentials.manage`, never return plaintext, and require
  `INTEGRATION_CREDENTIALS_KEY` when integration writes are enabled in production.
- Personal MCP API keys have a separate owner-only secret access flow; ordinary lists and audit reads exclude plaintext. See [`mcp.md`](mcp.md) for live scope checks, encrypted storage and legacy-key limits.
- Content management does not configure platform credentials or synchronizers. Confirmed content XLSX rows are retained in the raw import warehouse and projected transactionally into
  versioned `content_analysis_facts`. The content facts API returns only the current version for a logical
  source/report/period/entity fact; it never returns raw workbook JSON. Callers must select one `reportType`
  before aggregating. Percentages, ROI, costs per order, and snapshots are exposed as non-additive observations,
  not averaged totals. Financial, payment, order, commission, cost, refund and ROI values require the content
  sensitive-metrics permission/scope and otherwise remain `null`.
- External capability discovery publishes the static content selector vocabulary at top-level
  `data.contentCatalog`. The dynamic `cogentia_get_content_sources` response publishes
  `data.reportTypes`, including per-report availability, contributing confirmed batch count,
  current fact count, and latest confirmation time. Clients must choose an exact catalog
  `reportType`, choose `metricKey` only from that report's `metricKeys`, and query only report
  types whose dynamic status is `available`.
- External content facts and canonical entities use the shared `data.pagination` shape (`page`, `pageSize`,
  `total`, `hasMore`, `nextPage` and related fields). Their page limit is 10,000 and pageSize limit is 100.
  Callers must use only selectors advertised by
  `cogentia_get_capabilities`; unknown, repeated, or out-of-range selectors fail with MCP isError and statusCode 422 rather than
  falling back to an unfiltered result.
- External content analytics accepts the same bounded `page` and `pageSize` selectors. For non-additive
  snapshots and rates, `seriesPagination` is present beside the already-paged `series`; callers continue with
  `seriesPagination.nextPage` until `hasMore` is false. For additive grouped series it is `null` because the
  grouped result is unpaginated. In both cases `totals` remains the complete, single-report calculation and
  must never be recomputed by summing paged observations.

When adding or changing a stable endpoint:

1. Update the runtime route, permission gate and response sanitization.
2. Add focused backend tests for success, authorization and sensitive-field behavior.
3. Update the matching frontend service and tests.
4. Update `openapi.yaml` when the endpoint belongs to the maintained contract subset.
5. Run `bash scripts/check-all.sh`.

Current architecture and dependency direction are documented in
[`../architecture.md`](../architecture.md).
