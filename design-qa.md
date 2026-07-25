# 平台连接中心 Design QA

## Evidence

- Source visual truth: `/Users/junyu/.codex/generated_images/019f9834-0bab-7291-8674-90974f3feb44/call_XEcvK7yOlQH9RW6niCXenz1V.png`
- Browser implementation: `/Users/junyu/DevProjects/Cogentia/artifacts/design-qa/platform-connectors-implementation-v2.png`
- Full-view comparison: `/Users/junyu/DevProjects/Cogentia/artifacts/design-qa/platform-connectors-comparison-v2.png`
- Focused table comparison: `/Users/junyu/DevProjects/Cogentia/artifacts/design-qa/platform-connectors-table-comparison.png`
- Focused authorization flow: `/Users/junyu/DevProjects/Cogentia/artifacts/design-qa/platform-connectors-authorization.png`
- Viewport: 1488 × 1058 CSS px
- Source pixels: 1487 × 1058
- Implementation pixels: 1488 × 1058
- Density normalization: device scale factor 1; no scaling was required. The source is one pixel narrower and was kept at native size in the side-by-side comparison.
- State: desktop, light theme, authenticated system administrator. The latest implementation screenshot shows one real local authorization draft; the earlier focused table comparison retains the source-equivalent populated QA state.

## Findings

No actionable P0, P1, or P2 issue remains.

- Fonts and typography: the implementation uses Cogentia's existing Chinese system font stack and numeric font token. Heading, table label, status, and helper-copy hierarchy remain legible at the target viewport. The implementation is slightly denser than the source because it preserves the existing DataTable component.
- Spacing and layout rhythm: header, two alert bands, health summary, and seven-row table follow the source hierarchy. Existing Cogentia sidebar width and DataTable controls are intentionally preserved instead of cloning the mock's alternate shell.
- Colors and visual tokens: success, warning, danger, active, border, surface, and brand colors use existing Cogentia semantic tokens. The primary action is navy instead of the mock's brighter blue because the production design system owns the brand token.
- Image quality and asset fidelity: the page introduces no new raster or generated decorative assets. It reuses the existing Cogentia logo and Lucide icon set; no source asset is replaced by handcrafted SVG, CSS illustration, emoji, or placeholder artwork.
- Copy and content: the seven platform names, health states, shop counts, sync times, and customer-service limitations are visible. “数据覆盖” was intentionally changed to “接入能力”; the API currently proves platform capability, not live record completeness, so percentages would be misleading before a real platform sync.
- Authorization flow: the modal uses the same surface, border, radius, status, form, and typography tokens as the connection center. Five steps are visibly separated into manual, system-owned, and adapter-owned completion modes. The fixed footer remains visible while long content scrolls.

## Expected Product Constraints

- The source mock uses a different application shell, top bar, and expanded module navigation. The implementation keeps the repository's existing AppShell and reserved center navigation.
- The source shows completeness percentages. The implementation shows supported, conditional, callback-only, and file-fallback capability states until real synchronized row counts can calculate completeness.
- The source includes pagination for seven rows. The implementation keeps all seven fixed platform rows on one page and retains standard DataTable filtering and preference controls.

## Focused Region Evidence

The focused table comparison covers the full seven-row platform table at readable native resolution. Platform name, shop count, authorization state, last successful sync, trade capability, customer-service limitation, and the visible “查看” action were checked.

The authorization screenshot is separate focused evidence because the source mock did not define that state. It verifies the newly requested extension against the production design system: security notice, progress list, masked credential state, fixed footer, and background context. The form fields and permission cards continue below the visible fold and were exercised through browser interaction.

## Comparison History

### Pass 1 — blocked

- P2: the page description existed only inside the PageHeader tooltip.
- P2: DataTable treated the “操作” column as a hidden row-action menu, so the source's visible “查看” action was absent.
- P2: decorative platform color blocks added visual noise not present in the source.
- State mismatch: the first-run database contained seven unconfigured platforms, so authorization alerts and health metrics could not be compared with the populated source.

Fixes:

- Added the visible descriptive sentence beneath the page header.
- Exposed a visible “查看” column and verified that it opens the platform detail drawer.
- Removed decorative color blocks.
- Populated only the disposable QA database with source-equivalent states and normalized timestamps to Asia/Shanghai.

### Pass 2 — blocked

- P1 semantic mismatch: capability catalog values were labeled “已接入” under a “数据覆盖” heading even though no record-level completeness calculation existed.
- P2: expiring authorization was counted as an authorization failure, producing two anomalies instead of the source's one failed authorization.

Fixes:

- Renamed the field to “接入能力” and changed labels to “支持 / 条件支持 / 仅回调 / 文件补充 / 不支持”.
- Counted only `reauth_required` as an authorization anomaly; expiry remains a separate warning alert.

### Pass 3 — passed

- Re-captured the same viewport and populated state.
- Verified the full-view and focused table comparisons together.
- Verified primary interactions: login, open platform detail, close detail, open connection form, submit a non-secret draft, and observe the success state.
- Browser console errors checked: none.

### Pass 4 — passed

- Re-captured the implementation at 1488 × 1058 after adding the seven-platform manual authorization workbench.
- Compared the source and implementation together in `platform-connectors-comparison-v2.png`; the application shell and table hierarchy remain unchanged.
- Captured the completed authorization state in `platform-connectors-authorization.png`; no P0/P1/P2 visual or interaction regression was found.
- Verified primary interactions: create a Taobao draft, open its detail, open manual authorization, save dummy App Key and App Secret through the dedicated endpoint, confirm both fields clear after success, confirm plaintext is absent from the rendered page, and record/revoke-capable manual progress.
- Verified responsive widths at 375, 768, 1024, and 1440 CSS px. Document and body scroll widths matched each viewport; no page-level horizontal overflow was present.
- Browser console errors checked: none.

## Follow-up Polish

- P3: add record-level completeness percentages only after platform adapters persist expected and received row counts.
- P3: add authorization expiry timestamps after the OAuth credential metadata contract is implemented.

## Final Result

final result: passed
