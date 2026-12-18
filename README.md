# CPA web search

A DSH bundle that replaces the official `web_search` tool on the routes it
manages with one of two CPA backends. `web_fetch` is never replaced: it keeps the
official DSH implementation on every route.

| backend | transport | default route | CPA requirement |
| --- | --- | --- | --- |
| `alpha` | `POST {baseURL}/alpha/search` | `gpt-*` models | a Codex-capable credential |
| `deepseek` | `POST {baseURL}/messages` with native `web_search_20250305` | `deepseek-*` models | a DeepSeek official, Anthropic-compatible channel |

The plugin is opt-in and off by default. Once enabled, it classifies each live
provider/model pair by the model-id prefix. The settings page can override any
registered pair, and routes that match no rule keep the official `web_search`.
Only third-party providers are managed: DSH's own `deepseek-official` and
`deepseek-account` routes are excluded from both routing and the settings page.

Managed routes never fall back. A missing credential, a missing session id,
an HTTP error, an invalid JSON body, an upstream error, or an empty response is
reported to the caller instead of silently running the official search.

## Documentation

Current state, architecture, module and code constraints are in [docs/README.md](docs/README.md); flow splitting, the issue bucket and the two questions are in [docs/project.md](docs/project.md#flows-and-issue-bucket). Local profile details and cross-project maintenance stay in the ignored `AGENTS.md` and `.local/`; session scripts and drafts go in the ignored `temp/<session ID or title>/`.

## Requirements

- DSH `^0.3.0-rc.3` (`engines.dsh`) and its Node.js minimum
  `^24.22.3 || >=26.13.1` (`engines.node`). On a managed Agent the plugin
  registers one canonical `web_search` definition in that Agent's scoped tool
  registry, keeping the official name, schema, renderer, card and output value,
  and registers the matching Agent-scoped prompt guidance even when DSH
  withholds the official tool because its own search provider is not ready.
- A reachable CPA instance. The endpoint is read from the routed provider's own
  profile: the same `providers.<id>.baseURL` that DSH's web settings write for
  the CPA route under `llm-pi-ai`. The plugin keeps no second copy, so changing
  the address in DSH settings is enough. `baseURL` exists only as an override
  for compositions where that lookup cannot see the profile.
- A CPA access key. The plugin reads the credential reference named by
  `apiKeyEnv` (default `CPA_API_KEY`), which should be the same reference the
  CPA provider in DSH's web settings uses. The value stays in the DSH
  credential store, and the plugin never reads the process environment.
- For `alpha`: a Codex-capable credential on CPA. The recommended, optional
  companion
  [`dsh-plugin-plain-session-id`](https://github.com/HanEightTurtle/dsh-plugin-plain-session-id)
  `>=0.3.3` is not required. When it is installed and active (its Loader row
  exists and is active), the companion resolves the same provider-facing
  session id that normal model requests use, including seeded subagents,
  conversation forks, and excluded provider routes. Its active Loader-row
  config is authoritative for the prefix list, seeded/fork lineage, custom
  lineage path, and excluded providers; this plugin's fields are only a
  fallback when that row cannot be read. Without an active companion, model
  requests keep the stored DSH session id and `alpha` sends that same stored
  id instead of failing.
- For `deepseek`: the model must be served by CPA's DeepSeek official
  (Anthropic-compatible) channel. An OpenAI-compatible channel translates the
  native server tool into an ordinary function tool, which DeepSeek does not
  execute as a search.

The `deepseek` backend never calls the companion. The companion is declared as
an optional peer dependency and recommended for `alpha`, but enabling the
takeover does not require it: installing this bundle does not install it.

## Install

Install the bundle from **Plugins → Add plugin** in DSH.

The companion is not installed with this bundle. Because it is an optional
peer dependency, pnpm leaves it out; installing and enabling it separately from
**Plugins → Add plugin** is recommended, not required:

```text
dsh-plugin-plain-session-id
```

The plugin page repeats the package name with a link to the
[companion repository](https://github.com/HanEightTurtle/dsh-plugin-plain-session-id)
and a shortcut to the plugin list while it is missing or inactive, but enabling
the takeover is allowed either way.

The package is also published on npm, so a registry install is available and
gives the Plugins page a version list to update from:

```sh
npm view dsh-cpa-web-search version
```

Install from a Git spec pinned to a full commit, or from a local checkout:

```text
github:HanEightTurtle/dsh-cpa-web-search#<40-character-commit>
```

The pin matters: DSH records a Git bundle's origin only from a spec pinned to a
full commit, and that is what its update operation compares against. A branch or
tag installs but cannot be updated in place.

Release publishing runs in CI: pushing a `vX.Y.Z` tag triggers the `publish`
workflow, which fails if the tag and `package.json`'s `version` disagree and
otherwise publishes through npm's trusted publisher. No npm token is stored in
the repository or in Actions secrets.

Use the Plugins page or `plugin_manager`'s `install_bundle`, not `dsh plugin add`
alone: the latter only forwards to pnpm and does not select the bundle in the
profile.

The package's `cordis.patch.yml` inserts the `cpa-web-search` row, so a normal
install needs no manual YAML and no copy of the CPA address. A hand-written profile entry looks like:

```yaml
- insert:
    - id: cpa-web-search
      name: dsh-cpa-web-search
      config:
        # No baseURL: the routed provider's profile supplies it.
        apiKeyEnv: "CPA_API_KEY"
        enabled: false
        excludeProviders:
          - deepseek-official
          - deepseek-account
```

The key stays in DSH credentials under the reference named by `apiKeyEnv`
(`CPA_API_KEY` by default). That is normally the reference the CPA provider in
DSH's web settings already declares, so no separate secret is needed. Then open
**Plugins → CPA Web Search** and save. The page offers the live provider/model
catalog, per-route overrides, and the alpha identity headers.

A local-directory install links the checkout into the profile. The plugin
resolves the companion through a normal Node import, `$DSH_PROFILE_DIR`, and the
Loader base URL, so a linked install can still find the profile's
`dsh-plugin-plain-session-id`.

## Routing

Classification looks only at the model id prefix. The provider id is used for
overrides and for the exclusion list:

| model id | default backend |
| --- | --- |
| `gpt-*` | `alpha` |
| `deepseek-*` | `deepseek` |
| anything else | not managed; official `web_search` |

`excludeProviders` (default `deepseek-official`, `deepseek-account`) always wins:
a listed provider is never managed, even when an override names it. Overrides
are per provider and model, so the same model id on two providers can be routed
differently. An override may be `alpha` or `deepseek`; "follow default" removes
it and restores the prefix rule.

The model-facing tool is built with the configured `maxQueries` bound, so the
model does not read the official `1–10` wording and then get rejected at the
plugin's lower limit. The route, overrides and saved state are resolved per
call; switching between two managed routes keeps the same tool definition and
registration.

## Configuration

| field | default | meaning |
| --- | --- | --- |
| `enabled` | `false` | master switch; when off, no replacement is registered |
| `baseURL` | `""` (auto) | explicit CPA API override; an empty value reads `providers.<id>.baseURL` from the routed provider's profile. `/alpha/search` or `/messages` is appended |
| `apiKeyEnv` | `CPA_API_KEY` | credential reference resolved through DSH credentials; normally the CPA provider's own `apiKeyEnv` |
| `excludeProviders` | `deepseek-official`, `deepseek-account` | provider ids that are never managed or listed; an empty array disables the filter |
| `overrides` | `{}` | `{ provider: { model: "alpha" \| "deepseek" } }`; the initial seed for manual overrides |
| `headers` | Codex `User-Agent` + `codex-tui` `Originator` | fixed identity headers for `alpha` only; an empty string suppresses a header |
| `sessionPrefixes` | `session-`, `session_`, `sess-`, `sess_` | fallback prefix list when the companion Loader row cannot supply its own |
| `shareSeededRoot` | `true` | `alpha`: fallback for a seeded subagent using its lineage root id |
| `shareForkLineage` | `true` | `alpha`: fallback for a conversation fork using its lineage id |
| `maxResults` | `15` | returned source cap; extras set `truncated` |
| `maxQueries` | `5` | queries per call; maximum 10, the official `searchMaxQueries` bound |
| `summaryMaxChars` | `800` | per-source `snippet` cap, also applied to an upstream `summary` |
| `includeAnswer` | `false` | put the upstream answer into the result `content` |
| `answerMaxChars` | `4000` | answer truncation limit |
| `maxOutputTokens` | `10000` | `alpha` `max_output_tokens` |
| `responseLength` | `short` | `alpha` `response_length`; `short`, `medium`, or `long` |
| `alphaTimeoutMs` | `60000` | `alpha` request timeout |
| `messagesTimeoutMs` | `90000` | `deepseek` request timeout |
| `messagesMaxTokens` | `8192` | `deepseek` `max_tokens`; a ceiling, not a target |
| `messagesMaxUses` | `5` | floor for the native `max_uses`; the request sends `max(this, query count)` |
| `messagesUserAgent` | `dsh-cpa-web-search/0.2.1` | `deepseek` `User-Agent`; an empty string suppresses it |
| `messagesAnthropicVersion` | `2023-06-01` | `anthropic-version` |
| `dataPath` | `$DSH_HOME/storages/cpa-web-search/state.json` | state file; set an absolute path only to override it |

`dataPath` resolves through `dshHomePath()`, `DSH_HOME`, and `~/.dsh`, in that
order. DSH exposes `dshHomePath` as a function; the plugin calls it rather than
treating it as a string.

The default alpha headers mirror the Codex parameter snapshot bundled with
official CPA:

```yaml
headers:
  User-Agent: "codex-tui/0.154.0 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.154.0)"
  Originator: "codex-tui"
```

They do not need to be repeated in `cordis.patch.yml` unless they are being
overridden.

## Request behavior

### alpha

`web_search` keeps the official tool name, schema, renderer, and card. The
replacement sends the current provider-facing session id (following the
companion's prefix/lineage rules when it is active, otherwise the stored DSH
session id), the route model, the turn's real human prompt, and the queries:

```json
{
  "id": "<provider-facing session id>",
  "model": "gpt-example-large",
  "input": [{
    "type": "message",
    "role": "user",
    "content": [{"type": "input_text", "text": "the user's message"}],
    "internal_chat_message_metadata_passthrough": {
      "turn_id": "01900000-0000-7000-8000-000000000001",
      "create_time": 1700000000,
      "content_item_kinds": ["user.text"],
      "content_item_metadata": [{"provenance": {"type": "user"}}]
    }
  }],
  "commands": {"search_query": [{"q": "q1"}, {"q": "q2"}], "response_length": "short"},
  "settings": {"allowed_callers": ["direct"], "external_web_access": true},
  "max_output_tokens": 10000
}
```

The input text comes from the latest direct human message in the current turn;
synthetic user-role context such as `agent.inject()` notices is skipped. If no
such message is available, the plugin sends the queries as the input text and
omits the metadata. `turn_id` is derived deterministically from the session id
and turn number, and `create_time` is the message timestamp in seconds.

The response is read from `results[]`, normalized to `url`, `title`, `snippet`,
and `publishedAt`, deduplicated by URL, and capped at `maxResults`.

### deepseek

```json
{
  "model": "deepseek-flash",
  "max_tokens": 8192,
  "messages": [{"role": "user", "content": [{"type": "text", "text": "Perform a web search for the query: q1"}]}],
  "tools": [{"type": "web_search_20250305", "name": "web_search", "max_uses": 5}],
  "thinking": {"type": "disabled"}
}
```

Sources come from `content[]` → `web_search_tool_result` →
`web_search_result`, with `url`, `title`, `snippet`, and `page_age`. When a
result has no `snippet`, the plugin falls back to the response text block's
`citations[].cited_text` for the same URL. With `includeAnswer` on, the text
blocks become the result `content`. A `web_search_tool_result` error payload
(`web_search_tool_result_error` with an `error_code`) fails the call with that
code instead of being reported as an empty result.

A multi-query Messages response carries one result block per query. Results are
merged by rank: first item of every block, then the second item of every block,
and so on, matching DSH's official `mergeSearchResults` semantics. Filling the
budget block by block would let the first query consume every slot.

URLs are deduplicated on the form without a trailing `#<n>` citation anchor, but
the original first-seen URL is returned. Query strings are not removed: `?trk=`
and `?page=2` can mean either the same page or a genuinely different one, so the
plugin cannot merge them reliably.

`truncated` is `true` when sources were actually dropped by `maxResults`, or when
the response ends with `stop_reason: "max_tokens"` and the result stream may have
been cut. A block with fewer hits than another is not truncation.

`max_uses` bounds how many searches one request may execute, so the sent value is
`max(messagesMaxUses, query count)`. A fixed value below the query count would
silently search only the first few queries.

The `deepseek` backend sends the key as both `x-api-key` and
`Authorization: Bearer`. Response bodies are capped at 4 MiB; a larger body fails
the request instead of being parsed.

## Settings page and state

The page is served with the rest of the bundle and talks to the Host through
`/cpa-web-search-rpc`, registered only with the DSH 0.3 `connection.rpc.handle`
channel. DSH Connection owns transport, authentication and the RPC envelope,
and the handler still requires an owner peer. Only an explicit save writes the
state file.

The page also shows the CPA endpoint every provider would actually call, with
its source: `from the DSH provider settings` when the routed profile supplies
`providers.<id>.baseURL`, or `from the plugin config override` when `baseURL` is
set here. A provider managed by the prefix rule or a manual override with no
endpoint anywhere is listed in a **Missing CPA endpoint** warning, and its first
search would fail before the network.

Endpoint discovery runs in the Host half, so it appears only after DSH restarts
with this version. A page that is newer than the running Host shows **restart
DSH** instead of claiming the address is absent, and each unreadable provider
names its reason (`the profile could not be read`, `the provider settings have
no baseURL`, `the provider baseURL is not an http(s) URL without a query or
fragment`, `no provider settings entry`).

The `load` response carries `companionInstalled`. While it is `false`, the page
shows the optional recommendation with the package name, the repository link, a
plugin-list shortcut, and **Re-check** after installation, but it does not block
enabling. `save` accepts `enabled: true` whether or not the companion is
present.

The state file is written atomically with mode `0600`:

```json
{
  "version": 1,
  "enabled": true,
  "overrides": {"cpa": {"deepseek-flash": "alpha"}},
  "headers": {
    "User-Agent": "codex-tui/0.154.0 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.154.0)",
    "Originator": "codex-tui"
  },
  "updatedAt": "2026-12-13T05:00:00.000Z"
}
```

Only `version: 1` and the two configured header names (`User-Agent`,
`Originator`) are accepted. `overrides` stores manual choices only; an
unlisted pair follows the prefix rule. Once `headers` contains a field it is
explicit and takes precedence over the built-in default for that field, so
after an upgrade either use **Restore default** on the page or update the file
by hand. A stored document that omits a header field falls back to the
configured/built-in default for that field; an explicit empty string still
suppresses that header. Saving from the page persists the resolved header map,
so the live result and a later read after restart agree.

A corrupt state file keeps the configuration seed and reports the read error on
the page. Concurrent saves are serialized, so the last requested save wins
without an older write landing on top of it.

## Relationship to Codex `web.run`

The plugin deliberately exposes only the official `web_search` shape. Commands
that depend on Codex's `web.run` session state are not available:

| capability | Codex CLI | this plugin | reason |
| --- | --- | --- | --- |
| `search_query` | yes | yes | alpha sends it |
| `open` | yes | no | a lone `open` only returns page text, which official `web_fetch` already does |
| `find`, `click` | yes | no | they need `open`'s `ref_id`; DSH has no model-visible parameter or channel for the chain |
| `screenshot`, `image_query` | yes | no | DSH tool results have no inline-image channel |
| `domains`, `recency`, `lineno` | yes | no | the official `{queries}` schema is fixed and cannot gain visible parameters |
| `ref_id` round-trip | yes | no | it exists to feed `open`/`find`/`click`; the official schema forbids extra fields |

`web_fetch` stays official on every route. It returns the whole page as text
(local HTTP plus turndown), so the model can read a result directly instead of
calling `open`.

## Development

All tests are offline and inject a fake `fetch`; no request reaches CPA:

```sh
npm run check   # syntax checks plus node --test
npm test
```

The suite covers endpoint construction, canonical tool schema/renderer/card,
request bodies, alpha and deepseek response parsing, rank interleaving,
citation-anchor deduplication, truncation, citation fallback, snippet limits,
credential resolution, default and override routing, provider exclusion, alpha
turn semantics, the `web_fetch` guarantee, scoped registration and guidance
lifetime, stable definition identity across managed switches, stale-call
official fallback, absence of fallback on managed routes, model/route/state
changes, the optional companion and its raw-id fallback, companion readiness
reporting, companion error propagation, provider-profile `baseURL` discovery
and its page annotation, state read/write/corruption recovery, serialized
saves, Connection RPC admission, and client page registration.

## License

MIT
