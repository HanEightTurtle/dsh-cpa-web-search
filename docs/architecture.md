# Architecture-level description

## Plugin and DSH boundary

The bundle registers the Host side (replacing the official `web_search` tool implementation for managed routes) and a Client settings page. DSH still owns tools, sessions, providers, model catalog and credential storage. The plugin:

- reads the live provider/model catalog and the routed provider profile (`providers.<id>.baseURL` and `apiKeyEnv` in `llm-pi-ai`) through injected services rather than storing a second copy of connection details;
- keeps one canonical `web_search` `ToolDefinition` (official name, schema, renderer, card and output value, with the configured query bound) and registers it in the scoped registry of each managed Agent through the DSH 0.3 one-argument `agent.ctx.tools.register(tool)`; the same definition object is reused across managed routes;
- registers a matching `tool:web_search` prompt section in the Agent scope so the official fetch-aware guidance is present even when `dsh-tool-web` withholds its own tool because the official search provider is not ready;
- tracks `agent/created`, `agent/disposed`, `agent/status`, `session/event` (`model/selection`, `request/header`, `agent-preset/selected`) and settings saves, adding or removing the registration only when a route enters or leaves management or the takeover is toggled; it does not listen to `tools/change`;
- resolves the route, overrides and state at call time; a call still in flight after its route becomes unmanaged falls back to `ctx.web.search` through the official seam, while managed routes never fall back;
- never touches `web_fetch` or the official `web_search` implementation on unmanaged routes.

## Request pipeline

1. **Classification.** `defaultBackendForModel(model)` maps `gpt-*` to `alpha` and `deepseek-*` to `deepseek`; model ids are lower-cased and trimmed. The exclusion list (`deepseek-official`, `deepseek-account` by default) always wins, even when an explicit override names the provider. Explicit overrides `{ provider: { model: backend } }` are per provider/model so the same model on two providers can route differently; "follow default" removes the override.
2. **Orchestration gate.** When `enabled` is false no replacement is registered. When true the plugin registers one canonical definition in each Agent whose route is managed and still resolves the routed provider/model per call, so a route that stops being managed keeps the official search and drops the registration at the next status transition.
3. **Credential and endpoint resolution.** The endpoint is the explicit `baseURL` override if set, otherwise the routed provider's `providers.<id>.baseURL`; `/alpha/search` or `/messages` is appended. The API key is resolved through the DSH credential store by `apiKeyEnv` (default `CPA_API_KEY`); the plugin never reads process environment variables for the key.
4. **Alpha request.** Uses the current provider-facing session id (following the active companion's prefix/lineage rules when available, otherwise the stored DSH session id), route model, the turn's real direct human prompt (skipping synthetic user-role context such as `agent.inject()` notices), deterministic `turn_id = f(session id, turn)`, `create_time` in seconds, `commands.search_query`, `response_length`, `allowed_callers: ["direct"]`, `external_web_access: true`, `max_output_tokens`. Fixed identity headers default to the Codex snapshot in `headers` (empty string suppresses a field). Responses are read from `results[]`, normalized to `url`/`title`/`snippet`/`publishedAt`, deduplicated by URL and capped at `maxResults`.
5. **DeepSeek request.** Sends `model`, `max_tokens: messagesMaxTokens`, one user message per query, native `web_search` server tool with `max_uses: max(messagesMaxUses, query count)`, `thinking: { type: disabled }`, and `headers` with both `x-api-key` and `Authorization: Bearer`, plus `anthropic-version` and `messagesUserAgent`. Results come from `content[] → web_search_tool_result → web_search_result`; snippets fall back to text-block `citations[].cited_text` for the same URL; `includeAnswer` maps text blocks to `content`; tool-result error payloads fail with the upstream error code. Multi-query blocks are rank-interleaved; URLs are deduplicated ignoring trailing `#<n>` anchors; `truncated` reflects dropped sources or `stop_reason: max_tokens`.
6. **No fallback for managed routes.** Every failure in a managed route (missing key/session, HTTP error, bad JSON, upstream error, empty response, body over 4 MiB) is reported to the caller; the official search is never invoked as a fallback for that call. Only a stale call whose route or the takeover is no longer managed delegates to the official `ctx.web.search` seam.

## Optional companion

`dsh-plugin-plain-session-id` is declared as an optional peer and recommended for `alpha`; enabling the takeover does not require it. When installed and active (its Loader row exists and is active), the companion's active Loader-row config is authoritative for prefixes, seeded/fork lineage, custom lineage path and excluded providers; this plugin's fields are only a fallback when that row cannot be read. The lookup resolves through normal Node import, `$DSH_PROFILE_DIR` and the Loader base URL, so a linked install can still find the profile's companion. The `deepseek` backend never calls the companion; without an active companion `alpha` sends the stored DSH session id instead of failing.

## State, settings and ownership

- State lives at `$DSH_HOME/storages/cpa-web-search/state.json` (resolved via `dshHomePath()`, `DSH_HOME`, `~/.dsh` in that order; `dataPath` is an absolute override), written atomically with mode `0600`. Only `version: 1` and the two configured header names are accepted.
- The settings page talks to `/cpa-web-search-rpc` only through the DSH 0.3 `connection.rpc.handle` channel, which owns `/api` transport, authentication and the `client-request` / `server-response` envelope; the handler still requires an owner peer. Without the Connection RPC entry the page is disabled with a warning. Only explicit `save` writes the state file; concurrent saves are serialized.
- Endpoint discovery runs in the Host half; the page shows each provider's actual endpoint and its source, and lists providers without a valid endpoint under "Missing CPA endpoint". A page newer than the running Host displays "restart DSH" rather than claiming absence.
- The plugin does not persist request or response bodies, prompts or credentials; state stores only routing overrides, header values and timestamps.

## Design choices

- **No fallback and no hidden search stack**: managed routes report errors instead of silently delegating; `web_search` keeps its official schema and card.
- **Least-invasive DSH 0.3 registration**: DSH can hide the official `web_search` from an Agent when its selected search provider is not ready, so the plugin keeps a canonical definition in the Agent's own scope instead of cloning or replacing the official one. The definition identity is stable across managed model switches, and only the Agent scope is touched.
- **Cost-bounded defaults**: multi-query calls cost roughly 7k input tokens per extra query; `maxQueries` and `max_uses` are kept consistent so the model cannot request more queries than the request may execute.
- **Profile as the source of truth for connection**: keeping the endpoint and key reference in the DSH provider profile prevents drift between settings pages.
- **Explicit empty headers suppress fields**, and saved explicit headers win over new built-in defaults; after an upgrade the user either clicks "Restore default" or edits the state file.
