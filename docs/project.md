# Project-level description

## Purpose

`dsh-cpa-web-search` is a DeepSeek Harness (DSH) bundle that replaces the official `web_search` tool on the routes it manages with one of two CPA backends:

- `alpha`: `POST {baseURL}/alpha/search` with Codex-style `commands.search_query`.
- `deepseek`: `POST {baseURL}/messages` with the Anthropic-compatible native `web_search_20250305` server tool.

`web_fetch` is never replaced. The plugin is opt-in and off by default; routes that match no rule stay on the official `web_search`, and managed routes never fall back to it on errors.

## Current state and host baseline

- Package version: `0.1.2` (`package.json`). Runtime code does not export a version.
- DSH baseline: this release is a transitional dual-host release. `package.json` declares `engines.dsh = "^0.2.2-rc.5 || ^0.3.0-rc.3"`. It uses the host's legacy conditional `tools.register(tool, { when })` path on `0.2.2-rc.5` and the root-registry single-argument registration path on `0.3.0-rc.3`, including a compatible `web_search` definition when a PTC root or route readiness hides the official definition. Node.js minimum follows the host (`>=24.9.0` on 0.2.2-rc.5; `^24.22.3 || >=26.13.1` on 0.3.0-rc.3). The next release after this transition drops `0.2.x` support, removes the legacy `{ when }` registration path and its tests/docs, sets `engines.dsh` to `^0.3.0-rc.3`, and raises the Node.js floor to the 0.3 host minimum.
- Optional companion: `dsh-plugin-plain-session-id >=0.3.3` is an optional peer, recommended for `alpha` but not required. The plugin works without it and sends the stored DSH session id in that case.
- Published on npm with tag-triggered CI (`publish.yml`, trusted publishing / OIDC, provenance); no npm token in the repository or Actions secrets.

## Scope and constraints

### Behavior

- Managed routes are classified per provider/model from the live DSH catalog by model-id prefix (`gpt-*` → `alpha`, `deepseek-*` → `deepseek`); the settings page can override any registered pair. DSH first-party DeepSeek routes (`deepseek-official`, `deepseek-account`) are excluded from both routing and the settings page.
- Managed routes never fall back to the official search. A missing credential, missing session id, HTTP error, invalid JSON, upstream error or empty response is reported to the caller.
- The tool keeps the official `web_search` name, schema, renderer and card. The tool description's query bound is rewritten to the configured `maxQueries`.
- Credentials live in the DSH credential store and are resolved through the `apiKeyEnv` reference; the plugin never reads the process environment for keys.
- `alpha` identity header defaults mirror the Codex snapshot in `../cpa-plugins-custom-header/native_defaults.go` (`codexDefaultUA`/`codexDefaultOriginator`); an explicit `headers` block or saved state value takes precedence, and an empty string suppresses a header.
- `maxQueries` defaults to 5 (upper bound 10, the official `searchMaxQueries` contract), `messagesMaxTokens` to 8192, `maxResults` to 15. These are cost-related defaults measured against real input/output token use and must not be changed without re-checking the notes in `lib.js`/README.
- Multi-query `deepseek` results are merged by rank (first item of every block, then second, ...) to match DSH's official `mergeSearchResults`; URL deduplication ignores trailing `#<n>` citation anchors but keeps query strings. `truncated` is true when sources are dropped or the response ends with `stop_reason: "max_tokens"`.
- `deepseek` sends the key as both `x-api-key` and `Authorization: Bearer`; response bodies are capped at 4 MiB.
- State only accepts `version: 1`; no legacy migration. A corrupt state file keeps the configuration seed and reports the read error on the page. Concurrent saves are serialized.

### Data and safety

- Never commit credentials, API keys, state files, profile files or captured requests. The state file is written atomically with mode `0600`; its default location is `$DSH_HOME/storages/cpa-web-search/state.json`.
- Logs and diagnostics must not print the API key, full request/response bodies or credential values. Tests inject a fake `fetch` and make no network requests.
- The plugin sends requests only to the resolved CPA endpoint (provider profile `baseURL` or explicit override); it validates that the endpoint is an `http(s)` URL without query/fragment.

### Repository and documentation conventions

- `docs/` records only current landed behavior and knowledge; entry and level rules are in [docs/README.md](README.md). Lower levels link to upper constraints instead of repeating them.
- Temporary scripts, probes and drafts go in the ignored `temp/<session ID or title>/`; builds, tests and runtime do not depend on `temp/`.
- Local profile details, companion setup notes and cross-project maintenance belong in `AGENTS.md` and `.local/`, both ignored by Git.
- Changing code, defaults, protocol contracts or release metadata updates the owning documentation level and regression tests.

## Flows and issue bucket

Project flows are split into the main flow (trunk), special cases (branches) and an issue bucket. The main flow covers the vast majority of changes; a special case states its trigger, the added/removed/replaced steps relative to the main flow, where it rejoins the main flow and how it is verified; anything neither covers goes to the issue bucket for periodic agent review.

### Main flow

1. **Change and verify.** Confirm the owning documentation level and the affected DSH/CPA contract. Update tests and docs in the same change. Run `npm run check` (syntax checks + `node --test test/*.test.mjs`) locally; all tests stay offline with injected fake `fetch`. For the settings page, verify load/save behavior through `test/server.test.mjs` and `test/client.test.mjs`.
2. **Version and publish.** Runtime defaults and docs that mention the package version (`messagesUserAgent`, README) change together; manifest metadata and the awesome entry are checked by `scripts/check-manifest.mjs`. Publishing is tag-driven: `git tag -a vX.Y.Z -m 'X.Y.Z'` and push `main` + tag; CI checks the tag matches `package.json`, skips already-published versions and publishes through trusted publishing. Tag/package disagreement fails the workflow; do not re-tag a published version.
3. **Problem handling.** Existing flows handle known failures by their module rules. Anything neither the main flow nor a special case explains: preserve the state file and reproduction evidence, record a de-identified entry in the issue bucket without retrying uncertain mutations, and fix the owning level plus regression tests before closing the entry.

### Special cases

| Trigger | Steps relative to the main flow | Rejoin and verification |
| --- | --- | --- |
| Companion missing, inactive or its Loader row unreadable | `alpha` resolves the provider-facing session id through the active companion when available; otherwise it falls back to this plugin's configured fields and finally to the stored DSH session id. The settings page shows the recommendation and re-check action without blocking enablement | Return to the main request path; verify with `test/lib.test.mjs` companion/raw-id cases and `test/server.test.mjs` readiness/error propagation |
| Provider profile lacks a readable `baseURL` or the override is absent | Endpoint discovery falls back to the explicit `baseURL` override; if neither exists the provider is listed under "Missing CPA endpoint" and its first search fails before the network. A page newer than the running Host shows "restart DSH" instead of claiming absence | Fix the profile/override, return to the main flow; verify with `test/server.test.mjs` endpoint discovery cases |
| Corrupt state file or concurrent saves | Keep the configuration seed and report the read error; serialize concurrent saves so the last requested save wins and older writes cannot land on top | Restore or edit state/page and return to the main flow; verify with `test/state.test.mjs` corruption and serialized-save cases |
| `deepseek` response ends with `max_tokens` or extra `web_search_tool_result_error` | Preserve upstream error codes instead of reporting an empty result; mark `truncated` when result blocks may be cut; rank-interleave the remaining blocks | Return to the main response path; verify with `test/lib.test.mjs` truncation/error/merge cases |
| Older saved `X-Codex-Beta-Features` in state | Ignore the legacy header on read without rejecting the document; keep explicit `headers` values authoritative | Return to the main flow; verify with `test/state.test.mjs` legacy-header case |

### Issue bucket and review

The issue bucket records unknown scenarios outside the main flow and known special cases, plus items awaiting a decision because evidence is missing. The machine issue bucket is `.local/issues.md`, ignored by Git.

1. Merge duplicates; record first/last date, known occurrence count, impact, de-identified evidence, status, next review date and conclusion. Mark unknown counts as unknown and never double-count one event.
2. Before a write-capable maintenance task starts, check the review date per `AGENTS.md`; review all open items on the first maintenance after 7 days since the last review, and earlier when the same issue recurs or affects usability. Read-only tasks only report findings and do not edit records or widen authorization.
3. Answer both questions below for each open item and record the trade-off. Fix reproducible common defects in the main flow; add a special case with a clear trigger and regression tests; keep observing with the next evidence to collect when evidence is insufficient; record the closure basis when resolved or no longer applicable.
4. Update the review date and conclusion after a full review; never mark unreviewed items handled. There is no background scheduled job.

### The two questions

Maintain every main-flow step, special case and issue-bucket item by asking the same two questions:

1. If the exception did not happen this time, what did the ordinary user pay extra for it?
2. Would this work still be timely if done only after signs appear?

If the extra cost and timing trade-off cannot be stated, do not add the step or branch; keep observing or record it in the issue bucket.

## Repository layout

| Path | Content |
| --- | --- |
| `index.js` | Plugin exports and `apply` entry |
| `lib.js` | Routing, tool replacement, request/response handling, companion integration, state wiring |
| `defaults.js` | Shared constants, default routing rules, built-in headers |
| `state.js` | State validation, normalization and atomic store |
| `server.js` | Settings RPC catalog/load/save and admission |
| `client.js` | Settings page client |
| `cordis.patch.yml` | Bundle patch |
| `test/` | Offline fake-fetch test suite |
| `docs/` | Current state and knowledge docs, entry in [docs/README.md](README.md) |
| `temp/`, `AGENTS.md`, `.local/` | Ignored temporary work, local maintenance and issue bucket |
