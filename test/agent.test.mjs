import test from 'node:test'
import assert from 'node:assert/strict'
import { applyWith } from '../lib.js'

const TEST_BASE_URL = 'http://127.0.0.1:8317/v1'
const CONFIG = { baseURL: TEST_BASE_URL }

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function createEvents() {
  const handlers = new Map()
  return {
    on(name, listener) {
      const list = handlers.get(name) ?? []
      list.push(listener)
      handlers.set(name, list)
      return () => {
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
    emit(name, ...args) {
      for (const listener of [...(handlers.get(name) ?? [])]) listener(...args)
    },
  }
}

function createStore(initial = {}) {
  let state = { enabled: false, overrides: {}, headers: {}, ...initial }
  const listeners = new Set()
  return {
    path: '/tmp/cpa-web-search-agent-test/state.json',
    defaults: { headers: {} },
    get error() {
      return ''
    },
    get() {
      return clone(state)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async save(next) {
      state = {
        enabled: next.enabled === true,
        overrides: clone(next.overrides ?? {}),
        headers: clone(next.headers ?? {}),
      }
      for (const listener of [...listeners]) listener(clone(state))
      return clone(state)
    },
  }
}

function officialDefinition() {
  const calls = []
  return {
    calls,
    definition: {
      name: 'web_search',
      description: 'official web search',
      parameters: { queries: { type: 'array', required: true, items: { type: 'string' } } },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            content: { type: 'string' },
            sources: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: { url: { type: 'string', required: true }, title: { type: 'string' } },
              },
            },
            truncated: { type: 'boolean', required: true },
          },
        },
        render: () => [{ type: 'text', text: 'official' }],
      },
      async execute(args, exec) {
        calls.push({ args, exec })
        return { sources: [{ url: 'https://official.example/a' }], truncated: false }
      },
    },
  }
}

function compiledOfficialDefinition() {
  const calls = []
  return {
    calls,
    definition: {
      name: 'web_search',
      description: 'Search the web for current information. Returns an optional summary answer and a list of source URLs.',
      host: 'independent',
      parameters: {
        type: 'object',
        properties: {
          queries: {
            type: 'array',
            description: '1–10 search queries; their results are merged.',
            items: { type: 'string' },
          },
        },
        required: ['queries'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            content: { type: 'string' },
            sources: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  url: { type: 'string' },
                  title: { type: 'string' },
                  snippet: { type: 'string' },
                  summary: { type: 'string' },
                  publishedAt: { type: 'string' },
                },
                required: ['url'],
              },
            },
            truncated: { type: 'boolean' },
          },
          required: ['sources', 'truncated'],
        },
        render: () => [{ type: 'text', text: 'official' }],
      },
      async execute(args, exec) {
        calls.push({ args, exec })
        return { sources: [{ url: 'https://official.example/a' }], truncated: false }
      },
      isConcurrencySafe: () => true,
    },
  }
}

function createAgent(options = {}) {
  const id = options.id ?? 'session-1'
  let provider = options.provider ?? 'cpa'
  let model = options.model ?? 'gpt-example-large'
  let official = options.official
  const status = { value: options.status ?? 'idle' }
  const registrations = []
  const agent = {
    id,
    get status() {
      return status.value
    },
    get options() {
      return { provider, model }
    },
    model: {
      current: () => ({ provider, model }),
    },
    session: {
      id,
      requestContext: () => ({ provider, model }),
    },
    ctx: {
      tools: {
        get(name) {
          if (name === 'web_search') return official
          return undefined
        },
        register(definition, registrationOptions) {
          const record = { definition, options: registrationOptions, disposed: false }
          registrations.push(record)
          return () => {
            record.disposed = true
          }
        },
      },
    },
  }
  return {
    agent,
    registrations,
    setRoute(nextProvider, nextModel) {
      provider = nextProvider
      model = nextModel
    },
    setStatus(next) {
      status.value = next
    },
    setOfficial(next) {
      official = next
    },
  }
}

function createRegistryAgent(options = {}) {
  const id = options.id ?? 'session-1'
  let provider = options.provider ?? 'cpa'
  let model = options.model ?? 'gpt-example-large'
  let official = options.official
  let ptcRoot = options.ptcRoot === true
  const emitChange = options.emitChange === true
  const status = { value: options.status ?? 'idle' }
  const registrations = []
  let notify
  const agent = {
    id,
    get status() {
      return status.value
    },
    get options() {
      return { provider, model }
    },
    model: {
      current: () => ({ provider, model }),
    },
    session: {
      id,
      requestContext: () => ({ provider, model }),
    },
  }
  const tools = {
    // DSH 0.3 registry-root markers (the old service has neither).
    setRoot() {},
    include() {},
    get(name, scope) {
      if (name !== 'web_search') return undefined
      // A PTC root exposes only its program entry; official/registered
      // definitions remain bindings inside it.
      if (ptcRoot) return undefined
      if (scope === agent) {
        const own = registrations.find(record => !record.disposed)
        if (own !== undefined) return own.definition
      }
      return official
    },
    getAll(scope) {
      if (ptcRoot) return [{ name: 'run_code' }]
      const list = []
      if (official !== undefined) list.push({ name: 'web_search', parameters: official.parameters })
      const own = scope === agent ? registrations.find(record => !record.disposed) : undefined
      if (own !== undefined) list.push(own.definition)
      return list
    },
    register(definition) {
      if (arguments.length > 1) throw new Error('DSH 0.3 tools.register accepts one argument')
      const record = { definition, disposed: false, argumentCount: arguments.length }
      registrations.push(record)
      if (emitChange) notify?.('tools/change')
      return () => {
        record.disposed = true
        if (emitChange) notify?.('tools/change')
      }
    },
  }
  agent.ctx = { tools }
  return {
    agent,
    registrations,
    attachEvents(events) {
      notify = name => events.emit(name)
    },
    setRoute(nextProvider, nextModel) {
      provider = nextProvider
      model = nextModel
    },
    setStatus(next) {
      status.value = next
    },
    setOfficial(next) {
      official = next
    },
    setPtcRoot(next) {
      ptcRoot = next
    },
  }
}

function createCtx(agents = [], providerBaseURL = undefined, options = {}) {
  const events = createEvents()
  const loader = providerBaseURL === undefined
    ? undefined
    : {
        entries: () => [{ options: { name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { cpa: { baseURL: providerBaseURL } } } } }],
      }
  return {
    events,
    // A composition that only exposes the Loader through injection: `get` misses,
    // so discovery has to use the injected handle.
    ...options.injectOnlyLoader === true
      ? {
          inject: (services, callback) => {
            if (services.includes('loader') && loader !== undefined) {
              callback({ loader, effect: inner => inner() })
              return () => {}
            }
            return () => {}
          },
        }
      : {},
    on: (name, listener) => events.on(name, listener),
    get(name) {
      if (name === 'agents') return { list: () => agents }
      if (name === 'loader') return options.injectOnlyLoader === true ? undefined : loader
      return undefined
    },
    credentials: {
      resolve: async () => ({ value: 'sk-test' }),
      describe: async () => ({ configured: true }),
    },
    effect(callback) {
      return callback()
    },
    logger: { warn() {}, error() {} },
  }
}

function alphaPayload() {
  return {
    output: 'alpha answer',
    results: [{ url: 'https://alpha.example/a', title: 'Alpha', snippet: 'alpha' }],
  }
}

function messagesPayload(model = 'deepseek-flash') {
  return {
    id: 'msg_1',
    model,
    stop_reason: 'end_turn',
    content: [
      { type: 'server_tool_use', id: 'call_1', name: 'web_search', input: { query: 'q' } },
      {
        type: 'web_search_tool_result',
        tool_use_id: 'call_1',
        content: [{ type: 'web_search_result', title: 'Msg', url: 'https://messages.example/a', snippet: 'msg', page_age: '2026-01-02' }],
      },
      { type: 'text', text: 'answer' },
    ],
  }
}

function routedFetch(calls) {
  return async (url, init) => {
    calls.push({ url, init })
    if (url.endsWith('/alpha/search')) {
      return new Response(JSON.stringify(alphaPayload()), { status: 200 })
    }
    if (url.endsWith('/messages')) {
      return new Response(JSON.stringify(messagesPayload()), { status: 200 })
    }
    return new Response('not found', { status: 404 })
  }
}

function fakeCompanion() {
  return {
    resolvePrefixes: config => config.prefixes,
    defaultLineagePath: () => '/tmp/cpa-web-search-agent-test/fork-lineage.json',
    readLineage: () => new Map(),
    lineageParentOf: () => undefined,
    lineageRootFor: () => undefined,
    rootSessionId: () => undefined,
  }
}

function depsFor(store, fetchImpl) {
  return {
    store,
    fetchImpl,
    plainSessionIdModule: fakeCompanion(),
    registerSettingsRoute: false,
  }
}

const NO_OVERRIDES = {}

test('disabled by default: no replacement is registered', () => {
  const store = createStore({ enabled: false, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ official: official.definition })
  const dispose = applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)
  dispose()
})

test('the registered tool advertises the query bound the plugin enforces', async () => {
  // The official definition advertises the deployment's own range ("1–10" here).
  // Registering it unchanged would tell the model to send up to 10 queries and
  // then reject anything over 5.
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  official.definition.parameters.queries.description = '1–10 search queries; their results are merged.'
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })

  const record = fake.registrations[0]
  assert.equal(record.definition.parameters.queries.description, '1–5 search queries; their results are merged.')
  // The clone still shares the official output schema and renderer.
  assert.equal(record.definition.output, official.definition.output)
  // And the enforced bound matches what is advertised.
  await assert.rejects(
    record.definition.execute({ queries: ['a', 'b', 'c', 'd', 'e', 'f'] }, {
      agent: { session: { id: 's', requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) } },
      signal: new AbortController().signal,
    }),
    /at most 5 queries/,
  )
})

test('the endpoint is read from the routed provider profile', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx([], 'http://cpa.internal:8317/v1')
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  const fetches = []
  applyWith(ctx, {}, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  await fake.registrations[0].definition.execute({ queries: ['query'] }, {
    agent: { session: { id: 's', requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) } },
    signal: new AbortController().signal,
  })
  assert.equal(fetches[0].url, 'http://cpa.internal:8317/v1/messages')
})

test('an explicit baseURL overrides the provider profile', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx([], 'http://cpa.internal:8317/v1')
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  const fetches = []
  applyWith(ctx, { baseURL: 'http://override:1/v1' }, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  await fake.registrations[0].definition.execute({ queries: ['query'] }, {
    agent: { session: { id: 's', requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) } },
    signal: new AbortController().signal,
  })
  assert.equal(fetches[0].url, 'http://override:1/v1/messages')
})

test('the endpoint is still found when only injection exposes the Loader', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx([], 'http://injected:8317/v1', { injectOnlyLoader: true })
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  const fetches = []
  applyWith(ctx, {}, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  await fake.registrations[0].definition.execute({ queries: ['query'] }, {
    agent: { session: { id: 's', requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) } },
    signal: new AbortController().signal,
  })
  assert.equal(fetches[0].url, 'http://injected:8317/v1/messages')
})

test('the settings page endpoint lookup uses the injected Loader', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const loader = {
    entries: () => [
      {
        options: {
          name: '@deepseek-ai/dsh-llm-pi-ai',
          config: { providers: { cpa: { baseURL: 'http://injected-settings:8317/v1' } } },
        },
      },
      {
        options: { name: 'dsh-plugin-plain-session-id', config: {} },
        fiber: { state: 2 },
      },
    ],
  }
  let handler
  const ctx = {
    inject(services, callback) {
      if (services.includes('loader')) {
        callback({ loader, effect: inner => inner() })
        return () => {}
      }
      if (services.includes('connection') && services.includes('webServer')) {
        callback({
          webServer: { register: () => () => {} },
          connection: {
            rpc: {
              handle(channel, routeHandler) {
                handler = routeHandler
                return () => {}
              },
            },
          },
          effect: inner => inner(),
        })
        return () => {}
      }
      return () => {}
    },
    on() {
      return () => {}
    },
    llm: {
      listProviders: () => [{ id: 'cpa', name: 'CPA' }],
      listModels: async () => [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }],
    },
    get(name) {
      if (name === 'agents') return { list: () => [] }
      // The Loader is reachable only through injection here.
      return undefined
    },
    credentials: {
      resolve: async () => ({ value: 'sk-test' }),
      describe: async () => ({ configured: true }),
    },
    effect(callback) {
      return callback()
    },
    logger: { warn() {}, error() {} },
  }
  applyWith(ctx, {}, { store, fetchImpl: routedFetch([]), plainSessionIdModule: fakeCompanion() })
  assert.equal(typeof handler, 'function')
  const result = await handler('load', {}, undefined, { principal: { kind: 'owner' } })
  assert.equal(result.ok, true)
  assert.equal(result.value.catalog[0].baseURL, 'http://injected-settings:8317/v1')
  assert.equal(result.value.catalog[0].baseURLSource, 'provider')
  assert.deepEqual(result.value.endpointMissing, [])
})

test('a call with no endpoint anywhere fails before the network', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  const fetches = []
  applyWith(ctx, {}, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  await assert.rejects(
    fake.registrations[0].definition.execute({ queries: ['query'] }, {
      agent: { session: { id: 's', requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) } },
      signal: new AbortController().signal,
    }),
    /no CPA endpoint for provider "cpa"/,
  )
  assert.equal(fetches.length, 0)
})

test('a call with an invalid profile endpoint fails before the network', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx([], 'ftp://cpa.internal:8317/v1')
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  const fetches = []
  applyWith(ctx, {}, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  await assert.rejects(
    fake.registrations[0].definition.execute({ queries: ['query'] }, {
      agent: { session: { id: 's', requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) } },
      signal: new AbortController().signal,
    }),
    /invalid CPA endpoint for provider "cpa"/,
  )
  assert.equal(fetches.length, 0)
})

test('an explicit maxQueries override is advertised and enforced', () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  official.definition.parameters.queries.description = '1–10 search queries; their results are merged.'
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  applyWith(ctx, { ...CONFIG, maxQueries: 10 }, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations[0].definition.parameters.queries.description, '1–10 search queries; their results are merged.')
})

test('gpt-* defaults to alpha and replaces only web_search', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  const fetches = []
  const dispose = applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  assert.deepEqual(fake.registrations.map(record => record.definition.name), ['web_search'])
  const searchRecord = fake.registrations[0]
  assert.notEqual(searchRecord.definition, official.definition)
  assert.equal(searchRecord.definition.output, official.definition.output)
  assert.equal(searchRecord.options.when({ modelSelection: { provider: 'cpa', model: 'gpt-example-large' } }), true)
  assert.equal(searchRecord.options.when({ modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }), false)
  assert.equal(searchRecord.options.when({ modelSelection: { provider: 'cpa', model: 'claude-3' } }), false)

  const value = await searchRecord.definition.execute({ queries: ['query'] }, {
    agent: {
      session: {
        id: 'session-abc',
        requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }),
      },
    },
    signal: new AbortController().signal,
  })
  assert.equal(value.sources[0].url, 'https://alpha.example/a')
  assert.equal(value.sources[0].title, 'Alpha')
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/alpha/search')
  const body = JSON.parse(fetches[0].init.body)
  assert.equal(body.id, 'abc')
  assert.deepEqual(body.commands.search_query, [{ q: 'query' }])
  assert.equal(official.calls.length, 0)

  dispose()
  assert.equal(searchRecord.disposed, true)
})

test('deepseek-* defaults to DeepSeek official search; web_fetch is never replaced', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  const fetches = []
  applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  assert.deepEqual(fake.registrations.map(record => record.definition.name), ['web_search'])
  const record = fake.registrations[0]
  assert.equal(record.options.when({ modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }), true)
  assert.equal(record.options.when({ modelSelection: { provider: 'cpa', model: 'gpt-example-large' } }), false)
  assert.equal(record.options.when({ modelSelection: { provider: 'cpa', model: 'claude-3' } }), false)

  const value = await record.definition.execute({ queries: ['query'] }, {
    agent: {
      session: { requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
    },
    signal: new AbortController().signal,
  })
  assert.equal(value.sources[0].url, 'https://messages.example/a')
  assert.equal(value.sources[0].publishedAt, '2026-01-02')
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/messages')
  const body = JSON.parse(fetches[0].init.body)
  assert.equal(body.model, 'deepseek-flash')
  assert.deepEqual(body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }])
  assert.equal(official.calls.length, 0)
})

test('a model matching no default rule stays on the official tool', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'claude-3', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)
  assert.equal(official.calls.length, 0)
})

test('a provider+model override replaces the default backend', async () => {
  const overrides = { cpa: { 'gpt-example-large': 'deepseek', 'deepseek-flash': 'alpha' } }
  const store = createStore({ enabled: true, overrides })
  const ctx = createCtx()
  const official = officialDefinition()
  const gpt = createAgent({
    id: 'session-gpt',
    model: 'gpt-example-large',
    official: official.definition,
  })
  const deepseek = createAgent({
    id: 'session-deepseek',
    model: 'deepseek-flash',
    official: official.definition,
  })
  const fetches = []
  applyWith(ctx, { ...CONFIG, overrides }, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: gpt.agent })
  ctx.events.emit('agent/created', { agent: deepseek.agent })

  // gpt-example-large is overridden to deepseek and deepseek-flash to alpha: both
  // keep the same single web_search replacement, only the backend differs.
  assert.deepEqual(gpt.registrations.map(record => record.definition.name), ['web_search'])
  assert.deepEqual(deepseek.registrations.map(record => record.definition.name), ['web_search'])
  const gptRecord = gpt.registrations[0]
  const deepseekRecord = deepseek.registrations[0]

  await gptRecord.definition.execute({ queries: ['query'] }, {
    agent: { session: { id: 'session-gpt', requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }) } },
    signal: new AbortController().signal,
  })
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/messages')

  await deepseekRecord.definition.execute({ queries: ['query'] }, {
    agent: { session: { id: 'session-deepseek', requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }) } },
    signal: new AbortController().signal,
  })
  assert.equal(fetches[1].url, 'http://127.0.0.1:8317/v1/alpha/search')
  assert.equal(JSON.parse(fetches[1].init.body).id, 'deepseek')
  assert.equal(official.calls.length, 0)
})

test('the alpha backend sends the stored session id when the companion is unavailable', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  const fetches = []
  const deps = { ...depsFor(store, routedFetch(fetches)), plainSessionIdModule: null }
  applyWith(ctx, CONFIG, deps)
  ctx.events.emit('agent/created', { agent: fake.agent })
  const record = fake.registrations[0]

  const result = await record.definition.execute({ queries: ['query'] }, {
    agent: {
      session: {
        id: 'session-abc',
        requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }),
      },
    },
    signal: new AbortController().signal,
  })
  assert.equal(JSON.parse(fetches[0].init.body).id, 'session-abc')
  assert.equal(result.sources.length, 1)
  assert.equal(official.calls.length, 0)
})

test('a failing companion fails the alpha backend instead of using the raw id', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  const broken = {
    ...fakeCompanion(),
    lineageRootFor: () => {
      throw new Error('companion exploded')
    },
  }
  const deps = { ...depsFor(store, routedFetch([])), plainSessionIdModule: broken }
  applyWith(ctx, CONFIG, deps)
  ctx.events.emit('agent/created', { agent: fake.agent })
  const record = fake.registrations[0]

  await assert.rejects(record.definition.execute({ queries: ['query'] }, {
    agent: {
      session: {
        id: 'session-abc',
        requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }),
      },
    },
    signal: new AbortController().signal,
  }), /companion exploded/)
  assert.equal(official.calls.length, 0)
})

test('summaryMaxChars bounds the snippet returned to the model', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  const fetchImpl = async () => new Response(JSON.stringify({
    results: [{ url: 'https://alpha.example/long', title: 'Long', snippet: 'abcdefghij' }],
  }), { status: 200 })
  applyWith(ctx, { ...CONFIG, summaryMaxChars: 5 }, depsFor(store, fetchImpl))
  ctx.events.emit('agent/created', { agent: fake.agent })
  const record = fake.registrations[0]

  const value = await record.definition.execute({ queries: ['query'] }, {
    agent: {
      session: {
        id: 'session-abc',
        requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }),
      },
    },
    signal: new AbortController().signal,
  })
  assert.equal(value.sources[0].snippet, 'abcd…')
})

test('a missing CPA credential fails the managed route without falling back', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  ctx.credentials.resolve = async () => {
    throw new Error('missing credential CPA_API_KEY')
  }
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  const fetches = []
  applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  const record = fake.registrations[0]

  await assert.rejects(record.definition.execute({ queries: ['query'] }, {
    agent: {
      session: {
        id: 'session-abc',
        requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }),
      },
    },
    signal: new AbortController().signal,
  }), /missing credential/)
  assert.equal(official.calls.length, 0)
  assert.equal(fetches.length, 0)
})

test('the alpha backend refuses a request without a session id', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  const record = fake.registrations[0]

  await assert.rejects(record.definition.execute({ queries: ['query'] }, {
    agent: { session: { requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }) } },
    signal: new AbortController().signal,
  }), /requires a live DSH session id/)
})

test('model switches install and dispose the scoped replacement', () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  const record = fake.registrations[0]

  fake.setRoute('cpa', 'claude-3')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'claude-3' },
  })
  assert.equal(record.disposed, true)
  assert.equal(fake.registrations.length, 1)

  fake.setRoute('cpa', 'deepseek-flash')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'deepseek-flash' },
  })
  assert.equal(fake.registrations.length, 2)
})

test('a switch while running waits for idle', () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'claude-3', status: 'running', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)

  fake.setRoute('cpa', 'gpt-example-large')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'gpt-example-large' },
  })
  assert.equal(fake.registrations.length, 0)

  fake.setStatus('idle')
  ctx.events.emit('agent/status', { agent: fake.agent, status: 'idle' })
  assert.equal(fake.registrations.length, 1)
})

test('saving enabled=true installs and enabled=false disposes', async () => {
  const store = createStore({ enabled: false, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'gpt-example-large', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)

  await store.save({ enabled: true, overrides: NO_OVERRIDES, headers: {} })
  assert.equal(fake.registrations.length, 1)
  const record = fake.registrations[0]

  await store.save({ enabled: false, overrides: NO_OVERRIDES, headers: {} })
  assert.equal(record.disposed, true)
})

test('no official web_search means no deepseek replacement is created', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const fake = createAgent({ model: 'deepseek-flash', official: undefined })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)

  ctx.events.emit('tools/change')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(fake.registrations.length, 0)
})

test('tools/change installs the deepseek replacement once an official tool appears', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: undefined })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)

  fake.setOfficial(official.definition)
  ctx.events.emit('tools/change')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(fake.registrations.length, 1)
})

test('tools/change rebuilds the clone when the official web_search definition changes', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const fake = createAgent({ model: 'deepseek-flash', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  const first = fake.registrations[0]

  fake.setOfficial({ ...official.definition, description: 'updated official web_search' })
  ctx.events.emit('tools/change')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(first.disposed, true)
  assert.equal(fake.registrations.length, 2)
  assert.equal(fake.registrations[1].definition.description, 'updated official web_search')
})

test('the scoped replacement does not make tools/change rebuild in a loop', async () => {
  // Match the real ToolsService: a scoped registration shadows the official
  // lookup for that agent and register/dispose synchronously emit tools/change.
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  let active
  const registrations = []
  let agent
  const tools = {
    get(name, scope) {
      if (name !== 'web_search') return undefined
      return scope === agent ? (active ?? official.definition) : official.definition
    },
    register(definition) {
      if (registrations.length >= 5) throw new Error('web_search replacement looped')
      const record = { definition, disposed: false }
      registrations.push(record)
      active = definition
      ctx.events.emit('tools/change')
      return () => {
        record.disposed = true
        if (active === definition) active = undefined
        ctx.events.emit('tools/change')
      }
    },
  }
  agent = {
    id: 'session-loop',
    status: 'idle',
    options: { provider: 'cpa', model: 'deepseek-flash' },
    model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
    session: {
      id: 'session-loop',
      requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }),
    },
    ctx: { tools },
  }
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].disposed, false)

  ctx.events.emit('tools/change')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].disposed, false)
})

test('each agent follows its own route and backend', () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = officialDefinition()
  const childA = createAgent({ id: 'session-a', model: 'gpt-example-large', official: official.definition })
  const childB = createAgent({ id: 'session-b', model: 'claude-3', official: official.definition })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))

  ctx.events.emit('agent/created', { agent: childB.agent })
  ctx.events.emit('agent/created', { agent: childA.agent })
  assert.equal(childA.registrations.length, 1)
  assert.equal(childB.registrations.length, 0)

  childB.setRoute('cpa', 'deepseek-flash')
  ctx.events.emit('session/event', { id: childB.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'deepseek-flash' },
  })
  assert.equal(childB.registrations.length, 1)
})

test('DSH 0.3 registry roots: one-argument registration after delayed official readiness', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = compiledOfficialDefinition()
  const fake = createRegistryAgent({
    id: 'session-abc',
    model: 'gpt-example-large',
    official: undefined,
    emitChange: true,
  })
  fake.attachEvents(ctx.events)
  const fetches = []
  const dispose = applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)

  // DSH 0.3's tool-web publishes availability asynchronously during creation
  // and its AgentToolRegistry changes emit no tools/change. The running
  // transition syncs before the first step captures tools.
  fake.setOfficial(official.definition)
  fake.setStatus('running')
  ctx.events.emit('agent/status', { agent: fake.agent, status: 'running' })
  assert.equal(fake.registrations.length, 1)
  const record = fake.registrations[0]
  assert.equal(record.argumentCount, 1)
  assert.notEqual(record.definition, official.definition)
  assert.equal(record.definition.output, official.definition.output)
  assert.equal(record.definition.parameters.properties.queries.description, '1–5 search queries; their results are merged.')
  assert.equal(record.definition.host, 'independent')

  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(fake.registrations.length, 1)
  assert.equal(record.disposed, false)

  const value = await record.definition.execute({ queries: ['query'] }, {
    agent: {
      session: {
        id: 'session-abc',
        requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }),
      },
    },
    signal: new AbortController().signal,
  })
  assert.equal(value.sources[0].url, 'https://alpha.example/a')
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/alpha/search')
  assert.equal(JSON.parse(fetches[0].init.body).id, 'abc')
  assert.equal(official.calls.length, 0)
  dispose()
})

test('DSH 0.3 PTC root: fallback keeps official web_search contract without a lookup loop', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = compiledOfficialDefinition()
  const fake = createRegistryAgent({
    id: 'session-ptc',
    model: 'deepseek-flash',
    ptcRoot: true,
    official: official.definition,
    emitChange: true,
  })
  fake.attachEvents(ctx.events)
  const fetches = []
  const dispose = applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  const record = fake.registrations[0]
  assert.equal(record.argumentCount, 1)
  assert.equal(record.definition.name, 'web_search')
  assert.equal(record.definition.parameters.properties.queries.description, '1–5 search queries; their results are merged.')
  assert.equal(record.definition.output.render(undefined, {
    sources: [{ url: 'https://fallback.example/a', title: 'Fallback', snippet: 'snippet' }],
    truncated: false,
  })[0].text.startsWith('External web content follows.'), true)
  assert.equal(record.definition.presentCall({ queries: ['query'] }).kind, 'search')
  assert.equal(record.definition.presentResult({ queries: ['query'] }, {
    isError: false,
    meta: { sources: [{ url: 'https://fallback.example/a' }], truncated: false },
  }).card, 'web')

  ctx.events.emit('tools/change')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(fake.registrations.length, 1)
  assert.equal(record.disposed, false)

  const value = await record.definition.execute({ queries: ['query'] }, {
    agent: {
      session: {
        id: 'session-ptc',
        requestContext: () => ({ provider: 'cpa', model: 'deepseek-flash' }),
      },
    },
    signal: new AbortController().signal,
  })
  assert.equal(value.sources[0].url, 'https://messages.example/a')
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/messages')
  assert.equal(official.calls.length, 0)
  dispose()
})

test('DSH 0.3 native root: fallback covers an Agent whose official web_search stays hidden', async () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const fake = createRegistryAgent({
    id: 'session-hidden',
    model: 'deepseek-flash',
    official: undefined,
    emitChange: true,
  })
  fake.attachEvents(ctx.events)
  const dispose = applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)

  fake.setStatus('running')
  ctx.events.emit('agent/status', { agent: fake.agent, status: 'running' })
  assert.equal(fake.registrations.length, 1)
  const record = fake.registrations[0]
  assert.equal(record.definition.name, 'web_search')
  assert.equal(record.definition.parameters.properties.queries.description, '1–5 search queries; their results are merged.')

  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(fake.registrations.length, 1)
  assert.equal(record.disposed, false)
  dispose()
})

test('DSH 0.3 registry roots: route switches install and dispose without a when option', () => {
  const store = createStore({ enabled: true, overrides: NO_OVERRIDES })
  const ctx = createCtx()
  const official = compiledOfficialDefinition()
  const fake = createRegistryAgent({
    id: 'session-switch',
    model: 'gpt-example-large',
    official: official.definition,
  })
  fake.attachEvents(ctx.events)
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  const record = fake.registrations[0]
  assert.equal(record.argumentCount, 1)

  fake.setRoute('cpa', 'claude-3')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'claude-3' },
  })
  assert.equal(record.disposed, true)
  assert.equal(fake.registrations.length, 1)

  fake.setRoute('cpa', 'deepseek-flash')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'deepseek-flash' },
  })
  assert.equal(fake.registrations.length, 2)
  assert.equal(fake.registrations[1].argumentCount, 1)
})
