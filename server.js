import { DEFAULT_EXCLUDE_PROVIDERS, defaultBackendForModel, TOOL_NAME } from './defaults.js'
import { normalizeSettings } from './state.js'

const RPC_PATH = '/cpa-web-search-rpc'
const MAX_REQUEST_BYTES = 1024 * 1024
const ENDPOINT_PATTERN = /^[A-Za-z0-9_$.-]+$/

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

/** The endpoint name of a request path under {@link RPC_PATH}, else undefined. */
function endpointOf(rawUrl) {
  let pathname
  try {
    pathname = new URL(String(rawUrl), 'http://dsh.internal').pathname
  } catch {
    return undefined
  }
  if (!pathname.startsWith(`${RPC_PATH}/`)) return undefined
  const endpoint = pathname.slice(RPC_PATH.length + 1)
  return ENDPOINT_PATTERN.test(endpoint) ? endpoint : undefined
}

/** Read a JSON request body, bounded before the whole body is buffered. */
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = error => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', chunk => {
      if (settled) return
      size += chunk.length
      if (size > MAX_REQUEST_BYTES) {
        const error = new Error('request body too large')
        error.code = 'BODY_TOO_LARGE'
        fail(error)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', fail)
  })
}

/**
 * Answer the page directly on the Host HTTP server with the same
 * `client-request` / `server-response` envelope the Connection RPC channel
 * uses. Some Hosts build the Connection service without `webServer` in its own
 * injection, so `connection.rpc.handle` throws there; this route keeps the
 * settings page working and still admits only owner peers through
 * `connection.admit`.
 */
function createDirectRoute(connection, handler) {
  return async (req, res) => {
    let admission
    try {
      admission = typeof connection.admit === 'function' ? connection.admit(req) : undefined
    } catch (error) {
      res.writeHead(500)
      res.end('admission failed')
      return
    }
    if (admission !== undefined && admission !== null && 'rejection' in admission) {
      res.writeHead(admission.rejection)
      res.end(admission.rejection === 401 ? 'unauthorized' : 'forbidden')
      return
    }
    const peer = admission?.peer
    if (peer === undefined || peer === null || peer.principal?.kind !== 'owner') {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    const endpoint = endpointOf(req.url)
    if (req.method !== 'POST' || endpoint === undefined) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    const mediaType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
    if (mediaType !== 'application/json') {
      res.writeHead(415)
      res.end('content type must be application/json')
      return
    }
    let body
    try {
      body = await readJson(req)
    } catch (error) {
      if (error?.code === 'BODY_TOO_LARGE') {
        res.writeHead(413, { connection: 'close' })
        res.end()
        req.destroy()
        return
      }
      res.writeHead(400)
      res.end('body is not JSON')
      return
    }
    const rpcId = body !== null && typeof body === 'object' && typeof body.rpcId === 'string' ? body.rpcId : 'invalid-request'
    const respond = result => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ type: 'server-response', rpcId, result }))
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)
      || body.type !== 'client-request' || typeof body.rpcId !== 'string' || typeof body.method !== 'string') {
      respond(failure('gateway/bad-request', 'invalid client-request message'))
      return
    }
    if (body.method !== endpoint) {
      respond(failure('gateway/bad-request', `method ${JSON.stringify(body.method)} does not match endpoint ${JSON.stringify(endpoint)}`))
      return
    }
    try {
      respond(await handler(endpoint, body.payload, undefined, peer))
    } catch (error) {
      res.writeHead(500)
      res.end(`handler failure: ${String(error)}`)
    }
  }
}

/**
 * Register the same-origin settings endpoint used by the plugin page. The DSH
 * connection service owns admission and the response envelope; only an owner
 * peer may read or write the settings.
 */
export function registerSettingsRoute(ctx, store, config, deps = {}) {
  if (typeof ctx?.inject !== 'function') return
  ctx.inject(['connection', 'webServer'], scope => {
    const connection = scope.connection
    const webServer = scope.webServer
    if (connection === undefined || connection === null
      || webServer === undefined || webServer === null || typeof webServer.register !== 'function') {
      log(ctx, 'warn', `${TOOL_NAME}: settings page unavailable (connection or webServer missing)`)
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
          // The companion is opt-in: installing this bundle does not install it,
          // and enabling the takeover requires it, so the page reports readiness.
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
          if (settings.enabled === true && typeof deps.companionInstalled === 'function') {
            let ready = false
            try {
              ready = (await deps.companionInstalled()) === true
            } catch {
              ready = false
            }
            if (!ready) {
              const name = typeof deps.companionPackage === 'string'
                ? deps.companionPackage
                : 'dsh-plugin-plain-session-id'
              return failure('companion-required', `enabling the takeover requires ${name}; install and enable it in this profile first`)
            }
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
    if (typeof connection.rpc?.handle === 'function') {
      try {
        connection.rpc.handle(RPC_PATH, handler)
        return
      } catch (error) {
        // A Host whose Connection context cannot reach webServer throws here;
        // the direct route below provides the same envelope and admission.
        log(ctx, 'warn', `${TOOL_NAME}: Connection RPC channel unavailable (${error instanceof Error ? error.message : String(error)}); using the direct settings route`)
      }
    }
    try {
      const route = { kind: 'prefix', path: RPC_PATH, handler: createDirectRoute(connection, handler) }
      if (typeof scope.effect === 'function') {
        scope.effect(() => webServer.register(route), `${TOOL_NAME}: settings route`)
      } else {
        webServer.register(route)
      }
    } catch (error) {
      log(ctx, 'warn', `${TOOL_NAME}: settings route unavailable: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

export { RPC_PATH }
