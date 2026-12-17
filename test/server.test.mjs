import test from 'node:test'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import { buildCatalog, registerSettingsRoute, RPC_PATH } from '../server.js'

function createStore(initial = {}) {
  let state = { enabled: false, overrides: {}, headers: {}, ...initial }
  return {
    path: '/tmp/cpa-web-search-server-test/state.json',
    defaults: { headers: { Originator: '' } },
    get error() {
      return ''
    },
    get() {
      return state
    },
    async save(next) {
      state = next
      return state
    },
  }
}

function createRpcContext() {
  let handler
  const ctx = {
    inject(services, callback) {
      assert.deepEqual(services, ['connection', 'webServer'])
      callback({
        webServer: { register: () => () => {} },
        connection: {
          rpc: {
            handle(channel, routeHandler) {
              assert.equal(channel, RPC_PATH)
              handler = routeHandler
              return () => {}
            },
          },
        },
        effect(callback) {
          return callback()
        },
      })
    },
    logger: { warn() {}, error() {} },
  }
  return { ctx, handler: () => handler }
}

function owner() {
  return { principal: { kind: 'owner' } }
}

test('buildCatalog annotates every model with its default backend', async () => {
  const ctx = {
    llm: {
      listProviders: () => [
        { id: 'cpa', name: 'CPA' },
        { id: 'empty', name: '' },
      ],
      listModels: async id => id === 'cpa'
        ? [
            { id: 'gpt-example-large' },
            { id: 'deepseek-flash', name: 'DeepSeek Flash' },
            { id: 'claude-3' },
            { id: 'gpt-example-large' },
          ]
        : [],
    },
  }
  const { providers, error } = await buildCatalog(ctx)
  assert.equal(error, undefined)
  assert.equal(providers.length, 2)
  assert.deepEqual(providers[0].models.map(model => [model.id, model.defaultBackend]), [
    ['gpt-example-large', 'alpha'],
    ['deepseek-flash', 'deepseek'],
    ['claude-3', null],
  ])
  assert.equal(providers[0].models[1].name, 'DeepSeek Flash')
  assert.equal(providers[1].name, 'empty')
})

test('buildCatalog omits first-party providers the plugin must not manage', async () => {
  const ctx = {
    llm: {
      listProviders: () => [
        { id: 'deepseek-official', name: 'DeepSeek' },
        { id: 'deepseek-account', name: 'DeepSeek Account' },
        { id: 'cpa', name: 'CPA' },
      ],
      listModels: async () => [{ id: 'gpt-example-large' }],
    },
  }
  const { providers } = await buildCatalog(ctx, { excludeProviders: ['deepseek-official', 'deepseek-account'] })
  assert.deepEqual(providers.map(provider => provider.id), ['cpa'])
})

test('buildCatalog annotates each provider with the endpoint it would call', async () => {
  const ctx = {
    llm: {
      listProviders: () => [
        { id: 'cpa', name: 'CPA' },
        { id: 'other', name: 'Other' },
      ],
      listModels: async () => [{ id: 'deepseek-flash' }],
    },
  }
  const seen = []
  const { providers, endpointMissing, endpointLookup } = await buildCatalog(ctx, {
    baseURLFor: async provider => {
      seen.push(provider)
      return provider === 'cpa'
        ? { baseURL: 'http://cpa.internal:8317/v1', source: 'provider', reason: 'ok' }
        : { baseURL: '', source: '', reason: 'no-baseurl' }
    },
  })
  assert.deepEqual(seen, ['cpa', 'other'])
  assert.equal(providers[0].baseURL, 'http://cpa.internal:8317/v1')
  assert.equal(providers[0].baseURLSource, 'provider')
  assert.equal('baseURL' in providers[1], false)
  assert.equal(providers[1].baseURLReason, 'no-baseurl')
  assert.deepEqual(endpointMissing, ['other'])
  assert.equal(endpointLookup, 'partial')
})

test('buildCatalog omits the endpoint fields when no lookup is supplied', async () => {
  const ctx = { llm: { listProviders: () => [{ id: 'cpa' }], listModels: async () => [{ id: 'deepseek-flash' }] } }
  const { providers, endpointMissing, endpointLookup } = await buildCatalog(ctx)
  assert.equal('baseURL' in providers[0], false)
  // Nothing to compare against, so nothing is reported as missing.
  assert.deepEqual(endpointMissing, [])
  assert.equal(endpointLookup, 'unavailable')
})

test('buildCatalog treats a failing endpoint lookup as missing', async () => {
  const ctx = { llm: { listProviders: () => [{ id: 'cpa' }], listModels: async () => [{ id: 'deepseek-flash' }] } }
  const { providers, endpointMissing } = await buildCatalog(ctx, {
    baseURLFor: async () => {
      throw new Error('loader offline')
    },
  })
  assert.equal('baseURL' in providers[0], false)
  assert.equal(providers[0].baseURLReason, 'lookup-failed')
  assert.deepEqual(endpointMissing, ['cpa'])
})

test('buildCatalog ignores a provider with no managed model', async () => {
  const ctx = { llm: { listProviders: () => [{ id: 'cpa' }], listModels: async () => [{ id: 'claude-3' }] } }
  const { endpointMissing } = await buildCatalog(ctx, { baseURLFor: async () => ({ baseURL: '', source: '' }) })
  assert.deepEqual(endpointMissing, [])
})

test('buildCatalog counts a manually overridden model as managed', async () => {
  const ctx = { llm: { listProviders: () => [{ id: 'cpa' }], listModels: async () => [{ id: 'claude-3' }] } }
  const { endpointMissing } = await buildCatalog(ctx, {
    overrides: { cpa: { 'claude-3': 'alpha' } },
    baseURLFor: async () => ({ baseURL: '', source: '', reason: 'no-baseurl' }),
  })
  assert.deepEqual(endpointMissing, ['cpa'])
})

test('buildCatalog reports a provider listing failure without throwing', async () => {
  const ctx = {
    llm: {
      listProviders: () => {
        throw new Error('llm offline')
      },
    },
  }
  const result = await buildCatalog(ctx)
  assert.deepEqual(result.providers, [])
  assert.match(result.error, /llm offline/)
})

test('RPC load returns the catalog and settings to an owner', async () => {
  const store = createStore({ enabled: true, overrides: { cpa: { 'gpt-example-large': 'alpha' } } })
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, {
    buildCatalog: async () => ({ providers: [{ id: 'cpa', models: [] }], endpointMissing: [] }),
    credentialConfigured: async () => true,
  })
  const result = await handler()('load', {}, undefined, owner())
  assert.equal(result.ok, true)
  assert.equal(result.value.settings.enabled, true)
  assert.equal(result.value.credentialConfigured, true)
  assert.deepEqual(result.value.catalog, [{ id: 'cpa', models: [] }])
  assert.deepEqual(result.value.endpointMissing, [])
  assert.equal(result.value.endpointLookup, 'unavailable')
  assert.equal(result.value.dataPath, store.path)
  assert.deepEqual(result.value.excludedProviders, ['deepseek-official', 'deepseek-account'])
})

test('RPC load forwards the endpoint lookup and reports missing endpoints', async () => {
  const store = createStore()
  const { ctx, handler } = createRpcContext()
  let seenOptions
  registerSettingsRoute(ctx, store, { excludeProviders: [] }, {
    buildCatalog: async (_ctx, options) => {
      seenOptions = options
      return {
        providers: [{ id: 'cpa', models: [], baseURL: 'http://cpa.internal:8317/v1', baseURLSource: 'provider' }],
        endpointMissing: ['cpa'],
        endpointLookup: 'partial',
      }
    },
    baseURLFor: async () => ({ baseURL: 'http://cpa.internal:8317/v1', source: 'provider' }),
  })
  const result = await handler()('load', {}, undefined, owner())
  assert.equal(result.ok, true)
  assert.equal(typeof seenOptions.baseURLFor, 'function')
  assert.deepEqual(result.value.endpointMissing, ['cpa'])
  assert.equal(result.value.endpointLookup, 'partial')
  assert.equal(result.value.catalog[0].baseURL, 'http://cpa.internal:8317/v1')
})

test('RPC load forwards saved overrides to the catalog builder', async () => {
  const store = createStore({ overrides: { cpa: { 'claude-3': 'alpha' } } })
  const { ctx, handler } = createRpcContext()
  let seen
  registerSettingsRoute(ctx, store, {}, {
    buildCatalog: async (_ctx, options) => {
      seen = options.overrides
      return { providers: [] }
    },
  })
  const result = await handler()('load', {}, undefined, owner())
  assert.equal(result.ok, true)
  assert.deepEqual(seen, { cpa: { 'claude-3': 'alpha' } })
})

test('RPC save accepts the client envelope and persists it', async () => {
  const store = createStore()
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })
  const settings = {
    enabled: true,
    overrides: { cpa: { 'deepseek-flash': 'deepseek' } },
    headers: { Originator: 'codex_cli_rs' },
  }
  const result = await handler()('save', { settings }, undefined, owner())
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.settings, settings)
  assert.deepEqual(store.get(), settings)
})

test('RPC load reports companion readiness and its package name', async () => {
  const store = createStore()
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, {
    buildCatalog: async () => ({ providers: [] }),
    companionInstalled: async () => false,
    companionPackage: 'dsh-plugin-plain-session-id',
  })
  const result = await handler()('load', {}, undefined, owner())
  assert.equal(result.ok, true)
  assert.equal(result.value.companionInstalled, false)
  assert.equal(result.value.companionPackage, 'dsh-plugin-plain-session-id')
})

test('RPC save enables without the companion because it is only recommended', async () => {
  const store = createStore()
  let checks = 0
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, {
    buildCatalog: async () => ({ providers: [] }),
    companionInstalled: async () => {
      checks += 1
      return false
    },
    companionPackage: 'dsh-plugin-plain-session-id',
  })
  const result = await handler()('save', { settings: { enabled: true, overrides: {}, headers: {} } }, undefined, owner())
  assert.equal(result.ok, true)
  assert.equal(store.get().enabled, true)
  // Enabling does not probe or require the companion.
  assert.equal(checks, 0)
})

test('RPC save enables once the companion is installed', async () => {
  const store = createStore()
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, {
    buildCatalog: async () => ({ providers: [] }),
    companionInstalled: async () => true,
  })
  const result = await handler()('save', { settings: { enabled: true, overrides: {}, headers: {} } }, undefined, owner())
  assert.equal(result.ok, true)
  assert.equal(store.get().enabled, true)
})

test('RPC save rejects a bare settings object and reports a DSH error envelope', async () => {
  const store = createStore()
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })
  const result = await handler()('save', { enabled: true }, undefined, owner())
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'bad-request')
  assert.deepEqual(result.error.details, {})
  assert.deepEqual(store.get(), { enabled: false, overrides: {}, headers: {} })
})

test('RPC rejects a non-owner peer and an unknown method', async () => {
  const store = createStore()
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })
  const denied = await handler()('load', {}, undefined, { principal: { kind: 'viewer' } })
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'forbidden')
  const unknown = await handler()('other', {}, undefined, owner())
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'gateway/bad-request')
})

test('RPC save returns a bad-request when settings are invalid', async () => {
  const store = createStore()
  const { ctx, handler } = createRpcContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })
  const result = await handler()('save', { settings: { enabled: 'yes' } }, undefined, owner())
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'bad-request')
  assert.match(result.error.message, /enabled must be a boolean/)
})

function createDirectContext(peer = { principal: { kind: 'owner' } }) {
  let route
  const ctx = {
    inject(services, callback) {
      assert.deepEqual(services, ['connection', 'webServer'])
      callback({
        webServer: {
          register(candidate) {
            route = candidate
            return () => { route = undefined }
          },
        },
        connection: {
          // Hosts whose Connection context cannot reach webServer throw here.
          rpc: {
            handle() {
              throw new Error('cannot get property "webServer" without inject')
            },
          },
          admit() {
            return { peer }
          },
        },
        effect(callback) {
          return callback()
        },
      })
    },
    logger: { warn() {}, error() {} },
  }
  return { ctx, route: () => route }
}

function createExchange({ url = `${RPC_PATH}/load`, method = 'POST', contentType = 'application/json', query } = {}) {
  const req = new EventEmitter()
  req.url = query ?? url
  req.method = method
  req.headers = { 'content-type': contentType }
  req.destroy = () => {}
  let resumed = false
  req.resume = () => {
    resumed = true
  }
  const response = { status: 0, headers: {}, body: '' }
  const res = {
    writeHead(status, headers) {
      response.status = status
      Object.assign(response.headers, headers ?? {})
    },
    end(chunk) {
      response.body = chunk ?? ''
      req.emit('done')
    },
  }
  return {
    req,
    res,
    response,
    resumed: () => resumed,
    send: payload => {
      req.emit('data', Buffer.isBuffer(payload)
        ? payload
        : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)))
      req.emit('end')
    },
  }
}

test('the direct route answers the client envelope when the Connection channel is unusable', async () => {
  const store = createStore({ enabled: true })
  const { ctx, route } = createDirectContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [{ id: 'cpa', models: [] }] }) })
  assert.equal(route().kind, 'prefix')
  assert.equal(route().path, RPC_PATH)

  const exchange = createExchange()
  const done = new Promise(resolve => exchange.req.once('done', resolve))
  const call = route().handler(exchange.req, exchange.res)
  exchange.send({ type: 'client-request', rpcId: 'rpc-1', method: 'load', payload: {} })
  await done
  await call
  assert.equal(exchange.response.status, 200)
  const envelope = JSON.parse(exchange.response.body)
  assert.equal(envelope.type, 'server-response')
  assert.equal(envelope.rpcId, 'rpc-1')
  assert.equal(envelope.result.ok, true)
  assert.equal(envelope.result.value.settings.enabled, true)
  assert.deepEqual(envelope.result.value.catalog, [{ id: 'cpa', models: [] }])
})

test('the direct route rejects a non-owner peer and an unknown method', async () => {
  const store = createStore()
  const { ctx, route } = createDirectContext({ principal: { kind: 'viewer' } })
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })

  const denied = createExchange()
  const deniedDone = new Promise(resolve => denied.req.once('done', resolve))
  const denial = route().handler(denied.req, denied.res)
  await deniedDone
  await denial
  assert.equal(denied.response.status, 403)

  const owned = createDirectContext()
  registerSettingsRoute(owned.ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })
  const unknown = createExchange({ url: `${RPC_PATH}/other` })
  const unknownDone = new Promise(resolve => unknown.req.once('done', resolve))
  const call = owned.route().handler(unknown.req, unknown.res)
  unknown.send({ type: 'client-request', rpcId: 'rpc-2', method: 'load', payload: {} })
  await unknownDone
  await call
  const envelope = JSON.parse(unknown.response.body)
  assert.equal(envelope.result.ok, false)
  assert.equal(envelope.result.error.code, 'gateway/bad-request')
})

test('the direct route validates the media type, body, and envelope', async () => {
  const store = createStore()
  const { ctx, route } = createDirectContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })

  const wrongType = createExchange({ contentType: 'text/plain' })
  const wrongTypeDone = new Promise(resolve => wrongType.req.once('done', resolve))
  const wrongTypeCall = route().handler(wrongType.req, wrongType.res)
  await wrongTypeDone
  await wrongTypeCall
  assert.equal(wrongType.response.status, 415)

  const malformed = createExchange()
  const malformedDone = new Promise(resolve => malformed.req.once('done', resolve))
  const malformedCall = route().handler(malformed.req, malformed.res)
  malformed.send('not json')
  await malformedDone
  await malformedCall
  assert.equal(malformed.response.status, 400)

  const invalidEnvelope = createExchange()
  const invalidDone = new Promise(resolve => invalidEnvelope.req.once('done', resolve))
  const invalidCall = route().handler(invalidEnvelope.req, invalidEnvelope.res)
  invalidEnvelope.send({ type: 'client-request', rpcId: 'rpc-3', payload: {} })
  await invalidDone
  await invalidCall
  assert.equal(invalidEnvelope.response.status, 200)
  const envelope = JSON.parse(invalidEnvelope.response.body)
  assert.equal(envelope.type, 'server-response')
  assert.equal(envelope.rpcId, 'rpc-3')
  assert.equal(envelope.result.ok, false)
  assert.equal(envelope.result.error.code, 'gateway/bad-request')
})

test('the direct route answers an oversized body with 413 and drains it', async () => {
  const store = createStore()
  const { ctx, route } = createDirectContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })

  const oversized = createExchange()
  const done = new Promise(resolve => oversized.req.once('done', resolve))
  const call = route().handler(oversized.req, oversized.res)
  oversized.send(Buffer.alloc(1024 * 1024 + 1, 0x61))
  await done
  await call
  assert.equal(oversized.response.status, 413)
  assert.equal(oversized.response.headers.connection, 'close')
  assert.match(oversized.response.body, /too large/)
  assert.equal(oversized.resumed(), true)
})

test('the direct route stops quietly when the client aborts the request', async () => {
  const store = createStore()
  const { ctx, route } = createDirectContext()
  registerSettingsRoute(ctx, store, {}, { buildCatalog: async () => ({ providers: [] }) })

  const aborted = createExchange()
  const call = route().handler(aborted.req, aborted.res)
  aborted.req.emit('aborted')
  await call
  assert.equal(aborted.response.status, 0)
  assert.equal(aborted.response.body, '')
})
