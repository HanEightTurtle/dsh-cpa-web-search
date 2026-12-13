/** Shared constants for the CPA web_search replacement and its settings page. */

/**
 * The official tool this plugin replaces on the managed routes. `web_fetch` is
 * deliberately not replaced: the alpha `open` command only exists to feed the
 * follow-up `find`/`click`/`screenshot` commands, which DSH has no channel for,
 * so a bare `open` adds no capability over the official fetch.
 */
export const TOOL_NAME = 'web_search'

/** The plugin is opt-in: installing it alone must not change web_search. */
export const DEFAULT_ENABLED = false

/**
 * Providers the plugin must not manage or list. The plugin sends requests to
 * CPA, so only third-party routes are meaningful; DSH's first-party DeepSeek
 * routes use their own search and are never replaced by this plugin.
 */
export const DEFAULT_EXCLUDE_PROVIDERS = Object.freeze(['deepseek-official', 'deepseek-account'])

/** Per-route backends. `undefined` means "not managed by this plugin". */
export const BACKENDS = Object.freeze(['alpha', 'deepseek'])

/**
 * Default backend per model-id prefix. A model that matches no rule is left
 * unmanaged, so its route keeps the official `web_search`. The plugin page can
 * override any registered provider/model pair.
 */
export const DEFAULT_MODEL_BACKENDS = Object.freeze([
  { prefix: 'gpt-', backend: 'alpha' },
  { prefix: 'deepseek-', backend: 'deepseek' },
])

/** The default backend for a model id, or `undefined` when no rule matches. */
export function defaultBackendForModel(model) {
  if (typeof model !== 'string') return undefined
  const lower = model.trim().toLowerCase()
  if (lower === '') return undefined
  for (const rule of DEFAULT_MODEL_BACKENDS) {
    if (lower.startsWith(rule.prefix)) return rule.backend
  }
  return undefined
}

export const HEADER_NAMES = ['User-Agent', 'Originator']

/**
 * Header names earlier builds exposed. Stored state may still carry them; a
 * reader drops them instead of rejecting the whole settings document.
 */
export const LEGACY_HEADER_NAMES = Object.freeze(['X-Codex-Beta-Features'])

/**
 * Fixed values for the alpha identity headers. They mirror the Codex parameter
 * snapshot bundled with official CPA (`codexDefaultUA` and
 * `codexDefaultOriginator`), so a DSH alpha search presents itself the same way
 * `codex-tui` does. Re-read that snapshot before changing these values.
 *
 * CPA classifies the client by the `codex-tui/` UI prefix in the User-Agent;
 * check the CPA side before using an Agent string with another prefix.
 *
 * These are built-in defaults only: an explicit `headers` block, or a `headers`
 * object already saved in the state file, takes precedence. An empty string
 * suppresses a header.
 */
export const BUILTIN_HEADERS = Object.freeze({
  'User-Agent': 'codex-tui/0.154.0 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.154.0)',
  Originator: 'codex-tui',
})
