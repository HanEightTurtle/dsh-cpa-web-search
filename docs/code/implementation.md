# Code-level implementation and invariants

## Source map

| File | Role |
| --- | --- |
| `index.js` | Plugin exports (`name`, `inject`) and `apply` delegating to `applyWith` |
| `lib.js` | `applyWith`: config parsing, tool registration/replacement, routing, alpha/deepseek request/response handling, companion integration, state wiring, fallback-free error handling |
| `defaults.js` | Shared constants (`TOOL_NAME`, default enabled/exclusions/prefix backends), `defaultBackendForModel`, header names, built-in Codex headers |
| `state.js` | State schema validation/normalization (`normalizeOverrides`, `normalizeHeaders`, `normalizeSettings`), effective headers, atomic file store |
| `server.js` | Settings catalog builder and RPC route registration/admission |
| `client.js` | Settings page client module |
| `cordis.patch.yml`, `locale/*.json`, `assets/icon-180.png` | Bundle patch, locale metadata and storefront icon |
| `test/` | Offline fake-fetch tests |

## Invariants

- `web_fetch` is never replaced; `web_search` keeps the official tool name, schema, renderer and card. Only managed routes use the plugin implementation; unmanaged and excluded routes always use the official `web_search`. The query-bound rewrite handles both direct and compiled JSON Schema parameter shapes.
- Tool registration detects the host contract as a transitional dual-host shim: legacy services (DSH 0.2.2-rc.5) get `register(tool, { when })`; root-registry hosts (DSH 0.3) get single-argument `register(tool)` plus lifecycle sync, and a compatible fallback definition when a PTC root or route readiness hides the official definition. That fallback keeps the same schema, renderer, card and text output and falls back to `ctx.web` only on the unmanaged/disabled edge. The legacy `{ when }` branch is removed by the next release that drops 0.2.x support; `engines.dsh` then narrows to `^0.3.0-rc.3`.
- No fallback path: any managed-route failure reports the error to the caller instead of delegating to official search or retrying with a different backend.
- `excludeProviders` wins over explicit overrides; default routing is lower-cased prefix matching only (`gpt-` alpha, `deepseek-` deepseek).
- Credentials are resolved only through the DSH credential store (`apiKeyEnv` reference); the plugin never reads `process.env` for the API key and never logs or stores the resolved key.
- `max_uses` is always raised to at least the query count; the model-visible description uses the configured `maxQueries` bound, not the official hard-coded range.
- DeepSeek multi-query merging must be rank-interleaved; URL dedup ignores trailing `#<n>` anchors but keeps query strings; `truncated` reflects dropped sources or `max_tokens` stop reason.
- Alpha `turn_id` is deterministic from session id and turn; `create_time` is seconds; synthetic context notices are skipped when selecting the direct human message.
- Default headers mirror the Codex snapshot in `../cpa-plugins-custom-header/native_defaults.go`; explicit saved values take precedence and empty strings suppress fields.
- State accepts only `version: 1`, writes atomically with mode `0600`, serializes concurrent saves and keeps the configuration seed when the file is corrupt.
- RPC requires owner admission; only `save` writes state; endpoint discovery never invents a provider address and reports named failures.

## Tests and checks

- `npm run check` runs syntax checks for `lib.js`, `index.js`, `defaults.js`, `state.js`, `server.js`, `client.js` and `node --test test/*.test.mjs`; `npm test` runs the tests. Everything is offline with injected fake `fetch`.
- `test/lib.test.mjs` covers endpoint/body construction, alpha/deepseek parsing, rank interleaving, citation dedup, truncation, citations fallback, snippet limits, defaults and header behavior.
- `test/agent.test.mjs` covers tool replacement, model routing, exclusion, fallback absence, companion integration/fallback, provider baseURL discovery, state wiring and tool description bounds.
- `test/server.test.mjs`, `test/state.test.mjs`, `test/client.test.mjs` cover settings RPC admission/endpoint discovery, state read/write/corruption/legacy headers/serialized writes, and page registration.
- Version or metadata changes also update `package.json`, README configuration/current-version text, `cordis.patch.yml`, `lib.js` `messagesUserAgent`, the default-UA assertion and the awesome entry.
