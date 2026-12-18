# Code-level implementation and invariants

## Source map

| File | Role |
| --- | --- |
| `index.js` | Plugin exports (`name`, `inject`) and `apply` delegating to `applyWith` |
| `lib.js` | `applyWith`: config parsing, canonical `web_search` definition, per-Agent scoped registration and guidance, routing, alpha/deepseek request/response handling, companion integration, state wiring, fallback-free error handling |
| `defaults.js` | Shared constants (`TOOL_NAME`, default enabled/exclusions/prefix backends), `defaultBackendForModel`, header names, built-in Codex headers |
| `state.js` | State schema validation/normalization (`normalizeOverrides`, `normalizeHeaders`, `normalizeSettings`), effective headers, atomic file store |
| `server.js` | Settings catalog builder and `connection.rpc.handle` channel registration/admission |
| `client.js` | Settings page client module |
| `cordis.patch.yml`, `locale/*.json`, `assets/icon-180.png` | Bundle patch, locale metadata and storefront icon |
| `test/` | Offline fake-fetch tests |

## Invariants

- `web_fetch` is never replaced; `web_search` keeps the official tool name, schema, renderer, card and output value. Only managed routes use the plugin implementation; unmanaged and excluded routes keep the official `web_search`. The query bound is built into the canonical definition's `parameters.properties.queries.description` from `maxQueries`.
- Tool registration uses the DSH 0.3 Agent-scoped contract: one canonical definition object registered with `agent.ctx.tools.register(tool)` while the Agent's route is managed, disposed when it leaves management, the takeover is disabled, the Agent is disposed, or the plugin unloads. Route/state are read per call so managed-to-managed route switches do not re-register; there is no official-definition clone, fallback-definition branch or `tools/change` resync. A stale call whose route/state is no longer managed delegates to `ctx.web.search`.
- A matching Agent-scoped `tool:web_search` prompt section carries the official fetch-aware guidance even when `dsh-tool-web` withholds its own readiness-gated section.
- No fallback path on managed routes: any managed-route failure reports the error to the caller instead of delegating to official search or retrying with a different backend.
- `excludeProviders` wins over explicit overrides; default routing is lower-cased prefix matching only (`gpt-` alpha, `deepseek-` deepseek).
- Credentials are resolved only through the DSH credential store (`apiKeyEnv` reference); the plugin never reads `process.env` for the API key and never logs or stores the resolved key.
- `max_uses` is always raised to at least the query count; the model-visible description uses the configured `maxQueries` bound, not the official hard-coded range.
- DeepSeek multi-query merging must be rank-interleaved; URL dedup ignores trailing `#<n>` anchors but keeps query strings; `truncated` reflects dropped sources or `max_tokens` stop reason.
- Alpha `turn_id` is deterministic from session id and turn; `create_time` is seconds; synthetic context notices are skipped when selecting the direct human message.
- Default headers mirror the Codex snapshot in `../cpa-plugins-custom-header/native_defaults.go`; explicit saved values take precedence and empty strings suppress fields.
- State accepts only `version: 1` and known header names (`User-Agent`, `Originator`), writes atomically with mode `0600`, serializes concurrent saves and keeps the configuration seed when the file is corrupt.
- RPC uses only `connection.rpc.handle`, requires owner admission; only `save` writes state; endpoint discovery never invents a provider address and reports named failures.

## Tests and checks

- `npm run check` runs syntax checks for `lib.js`, `index.js`, `defaults.js`, `state.js`, `server.js`, `client.js` and `node --test test/*.test.mjs`; `npm test` runs the tests. Everything is offline with injected fake `fetch`.
- `test/lib.test.mjs` covers endpoint/body construction, canonical definition schema/renderer/card, alpha/deepseek parsing, rank interleaving, citation dedup, truncation, citations fallback, snippet limits, defaults and header behavior.
- `test/agent.test.mjs` covers the canonical tool definition and guidance, scoped registration lifetime, stable identity across managed switches, route/state changes, model routing, exclusion, fallback absence, companion integration/fallback, provider baseURL discovery, stale-call official fallback and PTC-root compatibility.
- `test/server.test.mjs`, `test/state.test.mjs`, `test/client.test.mjs` cover Connection RPC registration/owner admission/endpoint discovery, state read/write/corruption/known headers/serialized writes, and page registration.
- `test/manifest.test.mjs` covers the declared DSH/Node.js support range.
- Version or metadata changes also update `package.json`, README configuration/current-version text, `cordis.patch.yml`, `lib.js` `messagesUserAgent`, the default-UA assertion and the awesome entry.
