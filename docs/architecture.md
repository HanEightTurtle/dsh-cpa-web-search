# Architecture-level description

## Plugin and DSH boundary

The bundle registers the Host side (replacing the official `web_search` tool implementation for managed routes) and a Client settings page. DSH still owns tools, sessions, providers, model catalog and credential storage. The plugin:

- reads the live provider/model catalog and the routed provider profile (`providers.<id>.baseURL` and `apiKeyEnv` in `llm-pi-ai`) through injected services rather than storing a second copy of connection details;
- registers one tool under the official `web_search` name after resolving whether the orchestration/takeover is enabled and which provider/model pair is managed;
- supports both DSH tool contracts as a transitional dual-host release: legacy `tools.register(tool, { when })` on 0.2.2-rc.5, and one-argument root-registry registration on 0.3.0-rc.3 synced on `agent/created`, `agent/status` running (before the first step captures tools), model-selection changes and `tools/change`; the legacy branch is removed by the next release once 0.2.x support is dropped;
- under a 0.3 PTC root or when route readiness hides the official `web_search` definition, registers a compatible definition mirroring the shipped `dsh-tool-web` schema, renderer, card and text output, and uses `ctx.web` if the unmanaged/disabled fallback path calls it;
- never touches `web_fetch` or the official `web_search` implementation on unmanaged routes.

## Request pipeline

1. **Classification.** `defaultBackendForModel(model)` maps `gpt-*` to `alpha` and `deepseek-*` to `deepseek`; model ids are lower-cased and trimmed. The exclusion list (`deepseek-official`, `deepseek-account` by default) always wins, even when an explicit override names the provider. Explicit overrides `{ provider: { model: backend } }` are per provider/model so the same model on two providers can route differently; "follow default" removes the override.
2. **Orchestration gate.** When `enabled` is false no replacement is registered; when true the plugin registers the replacement and decides per call whether the routed provider/model is managed. Unmanaged routes keep the official search.
3. **Credential and endpoint resolution.** The endpoint is the explicit `baseURL` override if set, otherwise the routed provider's `providers.<id>.baseURL`; `/alpha/search` or `/messages` is appended. The API key is resolved through the DSH credential store by `apiKeyEnv` (default `CPA_API_KEY`); the plugin never reads process environment variables for the key.
4. **Alpha request.** Uses the current provider-facing session id (following the active companion's prefix/lineage rules when available, otherwise the stored DSH session id), route model, the turn's real direct human prompt (skipping synthetic user-role context such as `agent.inject()` notices), deterministic `turn_id = f(session id, turn)`, `create_time` in seconds, `commands.search_query`, `response_length`, `allowed_callers: ["direct"]`, `external_web_access: true`, `max_output_tokens`. Fixed identity headers default to the Codex snapshot in `headers` (empty string suppresses a field). Responses are read from `results[]`, normalized to `url`/`title`/`snippet`/`publishedAt`, deduplicated by URL and capped at `maxResults`.
5. **DeepSeek request.** Sends `model`, `max_tokens: messagesMaxTokens`, one user message per query, native `web_search` server tool with `max_uses: max(messagesMaxUses, query count)`, `thinking: { type: disabled }`, and `headers` with both `x-api-key` and `Authorization: Bearer`, plus `anthropic-version` and `messagesUserAgent`. Results come from `content[] → web_search_tool_result → web_search_result`; snippets fall back to text-block `citations[].cited_text` for the same URL; `includeAnswer` maps text blocks to `content`; tool-result error payloads fail with the upstream error code. Multi-query blocks are rank-interleaved; URLs are deduplicated ignoring trailing `#<n>` anchors; `truncated` reflects dropped sources or `stop_reason: max_tokens`.
6. **No fallback.** Every failure in a managed route (missing key/session, HTTP error, bad JSON, upstream error, empty response, body over 4 MiB) is reported to the caller; the official search is never invoked as a fallback.

## Optional companion

`dsh-plugin-plain-session-id` is declared as an optional peer and recommended for `alpha`; enabling the takeover does not require it. When installed and active (its Loader row exists and is active), the companion's active Loader-row config is authoritative for prefixes, seeded/fork lineage, custom lineage path and excluded providers; this plugin's fields are only a fallback when that row cannot be read. The lookup resolves through normal Node import, `$DSH_PROFILE_DIR` and the Loader base URL, so a linked install can still find the profile's companion. The `deepseek` backend never calls the companion; without an active companion `alpha` sends the stored DSH session id instead of failing.

## State, settings and ownership

- State lives at `$DSH_HOME/storages/cpa-web-search/state.json` (resolved via `dshHomePath()`, `DSH_HOME`, `~/.dsh` in that order; `dataPath` is an absolute override), written atomically with mode `0600`. Only `version: 1` is accepted; legacy `X-Codex-Beta-Features` is dropped on read.
- The settings page talks to `/cpa-web-search-rpc` using the DSH connection RPC envelope and owner admission; when the Connection context cannot reach `webServer`, the plugin registers the same path directly on the web server with the same envelope and admission. Only explicit `save` writes the state file; concurrent saves are serialized.
- Endpoint discovery runs in the Host half; the page shows each provider's actual endpoint and its source, and lists providers without a valid endpoint under "Missing CPA endpoint". A page newer than the running Host displays "restart DSH" rather than claiming absence.
- The plugin does not persist request or response bodies, prompts or credentials; state stores only routing overrides, header values and timestamps.

## Design choices

- **No fallback and no hidden search stack**: managed routes report errors instead of silently delegating; `web_search` keeps its official schema and card.
- **Cost-bounded defaults**: multi-query calls cost roughly 7k input tokens per extra query; `maxQueries` and `max_uses` are kept consistent so the model cannot request more queries than the request may execute.
- **Profile as the source of truth for connection**: keeping the endpoint and key reference in the DSH provider profile prevents drift between settings pages.
- **Explicit empty headers suppress fields**, and saved explicit headers win over new built-in defaults; after an upgrade the user either clicks "Restore default" or edits the state file.
