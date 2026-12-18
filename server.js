import { DEFAULT_EXCLUDE_PROVIDERS, defaultBackendForModel, TOOL_NAME } from './defaults.js'
import { normalizeSettings } from './state.js'

const RPC_PATH = '/cpa-web-search-rpc'

function log(ctx, level, message) {
  try {
    ctx?.logger?.[level]?.(message)
  } catch {
    /* logging must never break the route */
  }
}

function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * Live provider/model catalog for the settings page. Every registered model is
 * listed with the backend the default model-prefix rule gives it, so the page
 * can show "follow default" and let the user override any pair. Each provider
 * also carries the CPA endpoint the plugin would actually call: the page shows
 * it so the operator can confirm the resolved address without reading config.
 */
export async function buildCatalog(ctx, options = {}) {
  const excluded = new Set(Array.isArray(options.excludeProviders) ? options.excludeProviders.map(String) : [])
  const baseURLFor = typeof options.baseURLFor === 'function' ? options.baseURLFor : undefined
  let providers = []
  try {
    if (ctx?.llm !== undefined && typeof ctx.llm.listProviders === 'function') {
      providers = ctx.llm.listProviders()
    }
  } catch (error) {
    return { providers: [], error: `could not list providers: ${error instanceof Error ? error.message : String(error)}` }
  }
  const catalog = []
  for (const provider of Array.isArray(providers) ? providers : []) {
    const id = provider !== null && typeof provider === 'object' && typeof provider.id === 'string' ? provider.id : ''
    if (id === '' || excluded.has(id)) continue
    const name = typeof provider.name === 'string' && provider.name !== '' ? provider.name : id
    let models = []
    let error = ''
    try {
      if (ctx?.llm !== undefined && typeof ctx.llm.listModels === 'function') {
        models = await ctx.llm.listModels(id)
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    }
    const seen = new Set()
    const entries = []
    for (const model of Array.isArray(models) ? models : []) {
      const modelId = model !== null && typeof model === 'object' && typeof model.id === 'string' ? model.id : ''
      if (modelId === '' || seen.has(modelId)) continue
      seen.add(modelId)
      entries.push({
        id: modelId,
        name: typeof model.name === 'string' && model.name !== '' ? model.name : modelId,
        defaultBackend: defaultBackendForModel(modelId) ?? null,
      })
    }
    let endpoint = { baseURL: '', source: '', reason: 'no-entry' }
    if (baseURLFor !== undefined) {
      try {
        const resolved = await baseURLFor(id)
        if (resolved !== null && typeof resolved === 'object') {
          endpoint = {
            baseURL: typeof resolved.baseURL === 'string' ? resolved.baseURL : '',
            source: typeof resolved.source === 'string' ? resolved.source : '',
            reason: typeof resolved.reason === 'string' ? resolved.reason : 'ok',
          }
        }
      } catch {
        // A failed lookup reads as "no endpoint"; the page reports the miss.
        endpoint = { baseURL: '', source: '', reason: 'lookup-failed' }
      }
    }
    catalog.push({
      id,
      name,
      models: entries,
      ...endpoint.baseURL !== ''
        ? { baseURL: endpoint.baseURL, baseURLSource: endpoint.source }
        : baseURLFor !== undefined ? { baseURLReason: endpoint.reason } : {},
      ...error !== '' ? { error } : {},
    })
  }
  // A provider that would be managed by the prefix rule or a manual override
  // but has no endpoint anywhere cannot work; the page names it instead of
  // failing on the first call. Without a lookup there is nothing to compare
  // against, so an unknown endpoint is not reported as a missing one.
  const overrides = options.overrides !== null && typeof options.overrides === 'object'
    && !Array.isArray(options.overrides)
    ? options.overrides
    : {}
  const isOverridden = (providerId, modelId) => {
    const models = overrides[providerId]
    if (models === null || typeof models !== 'object' || Array.isArray(models)) return false
    const backend = models[modelId]
    return backend === 'alpha' || backend === 'deepseek'
  }
  const managed = catalog.filter(provider => (provider.models ?? []).some(model =>
    model.defaultBackend !== null || isOverridden(provider.id, model.id)))
  const endpointMissing = baseURLFor === undefined
    ? []
    : managed
        .filter(provider => typeof provider.baseURL !== 'string' || provider.baseURL === '')
        .map(provider => provider.id)
  const endpointLookup = baseURLFor === undefined
    ? 'unavailable'
    : endpointMissing.length === 0 ? 'ok' : 'partial'
  return { providers: catalog, endpointMissing, endpointLookup }
}

/**
 * Register the settings channel used by the plugin page on the DSH connection
 * RPC service. Connection owns the `/api` transport, authentication and the
 * `client-request` / `server-response` envelope; only an owner peer may read or
 * write the settings.
 */
export function registerSettingsRoute(ctx, store, config, deps = {}) {
  if (typeof ctx?.inject !== 'function') return
  ctx.inject(['connection'], scope => {
    const connection = scope.connection
    if (connection === undefined || connection === null || typeof connection.rpc?.handle !== 'function') {
      log(ctx, 'warn', `${TOOL_NAME}: settings page unavailable (connection RPC is missing)`)
      return
    }
    const catalogBuilder = deps.buildCatalog ?? buildCatalog
    const excludeProviders = Array.isArray(config?.excludeProviders)
      ? config.excludeProviders
      : [...DEFAULT_EXCLUDE_PROVIDERS]
    const handler = async (endpoint, payload, _signal, peer) => {
      if (peer === undefined || peer === null || peer.principal?.kind !== 'owner') {
        return failure('forbidden', 'owner access required')
      }
      try {
        if (endpoint === 'load') {
          const settings = store.get()
          const catalog = await catalogBuilder(ctx, {
            excludeProviders,
            baseURLFor: deps.baseURLFor,
            overrides: settings.overrides,
          })
          let credentialConfigured
          if (typeof deps.credentialConfigured === 'function') {
            try {
              credentialConfigured = (await deps.credentialConfigured()) === true
            } catch {
              credentialConfigured = false
            }
          }
          // The companion is recommended but optional: installing this bundle
          // does not install it, and the page shows a hint while it is missing.
          let companionInstalled
          if (typeof deps.companionInstalled === 'function') {
            try {
              companionInstalled = (await deps.companionInstalled()) === true
            } catch {
              companionInstalled = false
            }
          }
          return {
            ok: true,
            value: {
              catalog: catalog.providers ?? [],
              catalogError: catalog.error,
              endpointMissing: Array.isArray(catalog.endpointMissing) ? catalog.endpointMissing : [],
              endpointLookup: typeof catalog.endpointLookup === 'string' ? catalog.endpointLookup : 'unavailable',
              excludedProviders: excludeProviders,
              settings,
              defaults: { headers: store.defaults.headers },
              dataPath: store.path,
              warning: store.error,
              ...credentialConfigured !== undefined ? { credentialConfigured } : {},
              ...companionInstalled !== undefined
                ? {
                    companionInstalled,
                    companionPackage: typeof deps.companionPackage === 'string'
                      ? deps.companionPackage
                      : 'dsh-plugin-plain-session-id',
                  }
                : {},
            },
          }
        }
        if (endpoint === 'save') {
          if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
            return failure('bad-request', 'save payload must be an object')
          }
          if (!Object.hasOwn(payload, 'settings')) {
            return failure('bad-request', 'save payload must carry settings')
          }
          let settings
          try {
            settings = normalizeSettings(payload.settings)
          } catch (error) {
            return failure('bad-request', error instanceof Error ? error.message : String(error))
          }
          const saved = await store.save(settings)
          return { ok: true, value: { settings: saved, dataPath: store.path } }
        }
        return failure('gateway/bad-request', 'unknown method')
      } catch (error) {
        log(ctx, 'warn', `${TOOL_NAME}: settings request failed: ${error instanceof Error ? error.message : String(error)}`)
        return failure('internal', error instanceof Error ? error.message : String(error))
      }
    }
    try {
      if (typeof scope.effect === 'function') {
        scope.effect(() => connection.rpc.handle(RPC_PATH, handler), `${TOOL_NAME}: settings channel`)
      } else {
        connection.rpc.handle(RPC_PATH, handler)
      }
    } catch (error) {
      log(ctx, 'warn', `${TOOL_NAME}: settings channel unavailable: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

export { RPC_PATH }
