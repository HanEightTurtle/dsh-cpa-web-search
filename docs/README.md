# Project documentation

`docs/` records the current landed state of the plugin and knowledge that moves with the repository. It does not record machine paths, credentials, temporary investigations or release history. Pick the level that owns each constraint; write it once there and link to it from lower levels instead of repeating it.

| Level | Document | Records | Does not repeat |
| --- | --- | --- | --- |
| Project | [project.md](project.md) | Purpose, current version and host baseline, scope/non-goals, data and repository conventions, flows and issue-bucket review | Module fields, function-level flow |
| Architecture | [architecture.md](architecture.md) | Plugin/DSH boundary, routing and request pipeline, optional companion resolution, state ownership | Single configuration field, source-line walkthrough |
| Module | [modules/routing-and-requests.md](modules/routing-and-requests.md) · [modules/state-and-settings.md](modules/state-and-settings.md) | Routing/backends/request and response semantics; state, settings page, companion and installation | Constraints already stated above |
| Code | [code/implementation.md](code/implementation.md) | Source map, invariants, validation rules and test touchpoints | Restatement of upper-level rules |

Machine profile details, local deployment and cross-project maintenance belong in the ignored `AGENTS.md` and `.local/`. Session scripts and drafts belong in the ignored `temp/<session ID or title>/`. The user-facing reference remains [README.md](../README.md).

## Topic index

| Topic | Entry |
| --- | --- |
| Purpose, version baseline, scope, documentation rules | [project.md](project.md) |
| Main flow, special cases, issue bucket and the two questions | [Flows and review](project.md#flows-and-issue-bucket) |
| Plugin boundary, request pipeline, routing and state ownership | [architecture.md](architecture.md) |
| Model classification, backend selection, request/response contracts, merging and limits | [modules/routing-and-requests.md](modules/routing-and-requests.md) |
| Settings page, state file, endpoint discovery, companion, install/release | [modules/state-and-settings.md](modules/state-and-settings.md) |
| Source map, invariants and tests | [code/implementation.md](code/implementation.md) |
| Full user configuration, install and release instructions | [README.md](../README.md) |

## Documentation checks

- Changing the host baseline, package metadata or publishing flow updates [project.md](project.md#current-state-and-host-baseline), [README.md](../README.md) and the manifest/release tests.
- Changing routing, backend defaults, header defaults or request/response parsing updates [modules/routing-and-requests.md](modules/routing-and-requests.md) and `test/lib.test.mjs`.
- Changing state format, RPC admission or endpoint discovery updates [modules/state-and-settings.md](modules/state-and-settings.md) and `test/state.test.mjs`, `test/server.test.mjs`, `test/client.test.mjs`.
- Verification is always offline: `npm run check` / `npm test`; no live CPA or network request is part of the suite.
