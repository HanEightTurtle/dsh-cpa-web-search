# Routing, backends and requests

## Responsibility

This module defines how managed provider/model pairs are classified, how each backend builds requests and parses responses, and what limits apply. State and settings behavior live in [State and settings](state-and-settings.md).

## Routing and configuration

- DSH support is declared in `package.json` `engines.dsh`: this transitional release accepts `^0.2.2-rc.5 || ^0.3.0-rc.3`; the next release narrows it to `^0.3.0-rc.3` and removes the legacy 0.2.x tool-registration path.

- Model prefixes: `gpt-*` → `alpha`, `deepseek-*` → `deepseek`, anything else stays unmanaged (official `web_search`). Classification is lower-cased and trimmed.
- `excludeProviders` defaults to `deepseek-official`, `deepseek-account` and always wins, even over an explicit override. `excludeProviders: []` disables the filter.
- `overrides` is `{ provider: { model: "alpha" | "deepseek" } }`; "follow default" removes an override. The same model id on two providers can route differently.
- The model-visible tool description's query range is rewritten from the official `1–10` to the configured `maxQueries` bound. Both the direct parameter shape and the compiled JSON Schema shape (`parameters.properties.queries`) produced by `defineTool` are recognized.
- Full field table and defaults: see [README.md 的 Configuration](../../README.md#configuration). Key defaults: `enabled: false`, `baseURL: ""` (read provider profile), `apiKeyEnv: CPA_API_KEY`, `headers` = Codex UA + `codex-tui` originator, `maxResults: 15`, `maxQueries: 5`, `messagesMaxTokens: 8192`, `messagesMaxUses: 5`, `responseLength: short`, timeouts 60s (`alpha`) / 90s (`deepseek`). `dataPath` resolves through `dshHomePath()`, `DSH_HOME`, `~/.dsh`; a function is called rather than treated as a string.

## Alpha backend

- Transport: `POST {baseURL}/alpha/search`; identity headers from `headers` (explicit saved value wins over built-in default; empty string suppresses), default `User-Agent: codex-tui/...` and `Originator: codex-tui` matching `../cpa-plugins-custom-header/native_defaults.go`. Re-read that snapshot before changing values; CPA classifies clients by the `codex-tui/` UI prefix.
- Body: `{ id: provider-facing session id, model, input: [message with the latest direct human prompt], commands: { search_query: [{q}, ...], response_length }, settings: { allowed_callers: ["direct"], external_web_access: true }, max_output_tokens }`. When no direct human message is available, the queries themselves become the input text and metadata is omitted. `turn_id` is deterministic from session id and turn number; `create_time` is seconds from the message timestamp. Synthetic user-role context notices are skipped.
- Response: read `results[]`, normalize `url`/`title`/`snippet`/`publishedAt`, deduplicate by URL, cap at `maxResults`; dropped sources set `truncated`.
- Session id: with an active companion, follows its prefix/lineage rules; without, sends the stored DSH session id.

## DeepSeek backend

- Transport: `POST {baseURL}/messages`, key sent as both `x-api-key` and `Authorization: Bearer`, `anthropic-version` and `messagesUserAgent` (default `dsh-cpa-web-search/<version>`) headers.
- Body: `model`, `max_tokens: messagesMaxTokens`, one user message `Perform a web search for the query: q` per query, `tools: [{ type: "web_search_20250305", name: "web_search", max_uses: max(messagesMaxUses, query count) }]`, `thinking: { type: "disabled" }`. The request must target CPA's DeepSeek official Anthropic-compatible channel; an OpenAI-compatible channel would turn the native tool into an ordinary function tool that DeepSeek does not execute.
- Response parsing: sources from `content[] → web_search_tool_result → web_search_result` (`url`, `title`, `snippet`, `page_age`); missing snippet falls back to the response text block's `citations[].cited_text` for the same URL; `includeAnswer` maps text blocks to result `content`; a `web_search_tool_result_error` fails with its `error_code` instead of returning an empty result.
- Merging: a multi-query response has one result block per query. Results are merged by rank (first item of every block, then second, ...), matching DSH official `mergeSearchResults`; filling budget block-by-block would let the first query consume every slot.
- Deduplication ignores trailing `#<n>` citation anchors but returns the original first-seen URL; query strings are not removed (`?trk=`/`?page=2` may mean same or different page). `truncated` is true when sources are actually dropped by `maxResults`, or when `stop_reason: "max_tokens"` may have cut the result stream; a smaller block is not truncation.
- `max_uses` must cover the query count: a fixed lower value silently executes only the first queries.

## Limits and failure behavior

- Response bodies are capped at 4 MiB; a larger body fails instead of being parsed.
- Managed routes never fall back: missing credential, missing session id, HTTP error, invalid JSON, upstream error or empty response is reported to the caller.
- Every backend failure and malformed response is surfaced through the tool error path; nothing is logged with credentials or full bodies.

## Verification

- `test/lib.test.mjs` covers endpoint construction, request bodies, alpha/deepseek parsing, rank interleaving, citation-anchor deduplication, truncation, citation fallback, snippet limits and default values.
- `test/agent.test.mjs` covers tool replacement, model changes, absence of fallback and companion integration.
- Changing routing, defaults, headers or parsing updates this file, [project.md](../project.md) if cost/behavior defaults change, [README.md](../../README.md) configuration table and tests.
