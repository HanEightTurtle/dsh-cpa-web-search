# State, settings and companion integration

## Responsibility

This module covers the persistent state document, its validation, the settings RPC/page, endpoint discovery, companion readiness, and install/release metadata. Request routing and protocol parsing live in [Routing and requests](routing-and-requests.md).

## State file

- Default path `$DSH_HOME/storages/cpa-web-search/state.json`; override with an absolute `dataPath`. Written atomically with mode `0600`.
- Schema (`version: 1` only): `version`, `enabled`, `overrides` (manual choices only; unlisted pairs follow the prefix rule), `headers` (explicit values for `User-Agent` and `Originator`; once a field is present it takes precedence over built-in defaults for that field; explicit empty string suppresses the header), `updatedAt`.
- A stored document omitting a header field falls back to the configured/built-in default for that field. Saving from the page persists the resolved header map, so the live result and a later read after restart agree.
- Unknown header names are rejected; there is no legacy header migration.
- A corrupt state file keeps the configuration seed and reports the read error on the page. Concurrent saves are serialized so the last requested save wins without an older write landing on top.
- Only an explicit save writes state; load and page interactions do not mutate the file.

## Settings page and RPC

- Page is served with the rest of the bundle and talks to the Host through `/cpa-web-search-rpc` registered only with `connection.rpc.handle`; DSH Connection owns transport, authentication and the RPC envelope, and the handler still requires an owner peer. When the Connection RPC entry is missing the plugin logs a warning and the page is unavailable.
- `load` returns config, catalog (providers/models with default backend and endpoint source/warning), endpoint resolution per provider, `companionInstalled` and any warning. `save` validates the candidate and writes state only on success.
- Endpoint discovery runs in the Host half, so it appears only after DSH restarts with this version. A page newer than the running Host shows **restart DSH** instead of claiming the address is absent. Each unreadable provider names its reason (`the profile could not be read`, `the provider settings have no baseURL`, `the provider baseURL is not an http(s) URL without a query or fragment`, `no provider settings entry`).
- The page lists providers without a valid endpoint under **Missing CPA endpoint**; their first search would fail before the network.
- While the optional companion is missing or inactive, the page repeats the package name, branch link and a plugin-list shortcut with **Re-check**; enabling the takeover is allowed either way and `save` accepts `enabled: true` without a companion.

## Companion resolution

- `dsh-plugin-plain-session-id >=0.3.3` is an optional peer (not installed with this bundle). When its Loader row exists and is active, the companion's active Loader-row config is authoritative for prefix list, seeded/fork lineage, custom lineage path and excluded provider routes; this plugin's fields are only a fallback.
- The companion lookup goes through normal Node import, `$DSH_PROFILE_DIR` and the Loader base URL so a linked install can find the profile's companion. Without an active companion, `alpha` sends the stored DSH session id instead of failing; `deepseek` never calls the companion.
- Companion errors propagate to the caller (no silent fallback to official search); readiness is reported in `load` for the page.

## Install and release metadata

- Install from Plugins → Add plugin or a pinned Git spec (`github:HanEightTurtle/dsh-cpa-web-search#<40-char-commit>`); npm install gives version lists. The plugin does not install the companion.
- Version lives in `package.json`; when changing version, sync `lib.js` `DEFAULT_CONFIG.messagesUserAgent`, `cordis.patch.yml` `messagesUserAgent`, the `test/lib.test.mjs` default-UA assertion, README configuration table, package metadata/anonymous entry.
- The optional `react` peer is `^19.3.1`, matching the DSH 0.3 Web/Desktop client runtime; the Client plugin still uses the host-provided React module.
- DSH compatibility lives in `package.json` `engines.dsh`/`engines.node`: DSH `^0.3.0-rc.3`, Node.js `^24.22.3 || >=26.13.1`. DSH 0.2.x and the legacy conditional `{ when }` registration path are no longer supported.
- Release is tag-triggered (`vX.Y.Z`): workflow verifies tag vs `package.json`, skips already-published versions, publishes through npm trusted publishing (OIDC, provenance). The first publish of a new package name must be done manually with a temporary granular token because a trusted publisher can only be bound to an existing package; after binding, do not re-run the tag workflow for the manual version.

## Verification

- `test/state.test.mjs` covers read/write, corrupt recovery, known-header validation, explicit header precedence and serialized saves.
- `test/server.test.mjs` covers catalog/endpoint discovery reasons, Connection RPC channel registration, owner admission, companion readiness/errors and save validation.
- `test/client.test.mjs` covers page registration and interaction states.
- Changing state fields, RPC payloads or release metadata updates this file, [README.md](../../README.md) and tests.
