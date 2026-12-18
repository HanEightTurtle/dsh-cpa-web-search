import test from 'node:test'
import assert from 'node:assert/strict'
import { applyWith } from '../lib.js'

const TEST_BASE_URL = 'http://127.0.0.1:8317/v1'
const CONFIG = { baseURL: TEST_BASE_URL }
const NO_OVERRIDES = {}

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

function createSystemPrompt() {
  const sections = []
  return {
    sections,
    getSectionOrder(name) {
      return name === 'TOOL_WEB_SEARCH' ? 2000 : 0
    },
    section(definition) {
      const record = { definition, disposed: false }
      sections.push(record)
      return () => {
        record.disposed = true
      }
    },
  }
}

function createAgent(options = {}) {
  const id = options.id ?? 'session-abc'
  let provider = options.provider ?? 'cpa'
  let model = options.model ?? 'gpt-example-large'
  let webFetch = options.webFetch === true
  let runCode = options.ptcRoot === true
  let status = options.status ?? 'idle'
  const registrations = []
  const systemPrompt = createSystemPrompt()
  const agent = {
    id,
    get status() {
      return status
    },
    options: { provider, model },
    model: {
      current: () => ({ provider, model }),
    },
    session: {
      id,
      requestContext: () => ({ provider, model }),
    },
  }
  const tools = {
    setRoot() {},
    include() {},
    get(name, scope) {
      if (name === 'web_fetch') return webFetch ? { name: 'web_fetch' } : undefined
      if (name === 'run_code') return runCode ? { name: 'run_code' } : undefined
      return undefined
    },
    getAll(scope) {
      if (runCode) return [{ name: 'run_code' }]
      const list = []
      if (webFetch) list.push({ name: 'web_fetch' })
      const own = registrations.find(record => !record.disposed)
      if (own !== undefined) list.push(own.definition)
      return list
    },
    register(definition) {
      if (arguments.length > 1) throw new Error('DSH 0.3 tools.register accepts one argument')
      const record = { definition, disposed: false, argumentCount: arguments.length }
      registrations.push(record)
      return () => {
        record.disposed = true
      }
    },
  }
  agent.ctx = { tools, systemPrompt }
  return {
    agent,
    registrations,
    sections: systemPrompt.sections,
    setRoute(nextProvider, nextModel) {
      provider = nextProvider
      model = nextModel
    },
    setWebFetch(next) {
      webFetch = next
    },
    setStatus(next) {
      status = next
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
      if (name === 'web') return options.web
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

function messagesPayload() {
  return {
    id: 'msg_1',
    model: 'deepseek-flash',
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

function depsFor(store, fetchImpl, overrides = {}) {
  return {
    store,
    fetchImpl,
    plainSessionIdModule: fakeCompanion(),
    registerSettingsRoute: false,
    ...overrides,
  }
}

function latestRegistration(fake) {
  const record = fake.registrations.find(entry => !entry.disposed)
  assert.ok(record, 'expected a live web_search registration')
  return record
}

function activeSection(fake) {
  const record = fake.sections.find(entry => !entry.disposed)
  return record?.definition
}

function execAgent(fake, signal = new AbortController().signal) {
  return { agent: fake.agent, signal }
}

test('disabled by default: no replacement is registered', () => {
  const store = createStore({ enabled: false })
  const ctx = createCtx()
  const fake = createAgent({ model: 'gpt-example-large' })
  const dispose = applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)
  assert.equal(fake.sections.length, 0)
  dispose()
})

test('a managed route gets one canonical web_search definition with guidance', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ id: 'session-abc', model: 'deepseek-flash' })
  const fetches = []
  applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })

  const record = latestRegistration(fake)
  const definition = record.definition
  assert.equal(record.argumentCount, 1)
  assert.equal(definition.name, 'web_search')
  assert.equal(definition.description, 'Search the web for current information. Returns an optional summary answer and a list of source URLs.')
  assert.equal(definition.parameters.properties.queries.description, '1–5 search queries; their results are merged.')
  assert.equal(definition.host, 'independent')
  assert.equal(definition.timeoutMs, 90000)
  assert.equal(definition.isConcurrencySafe({ queries: ['q'] }), true)
  assert.equal(typeof definition.output.render, 'function')
  assert.equal(typeof definition.output.presentationMeta, 'function')
  assert.equal(typeof definition.presentCall, 'function')
  assert.equal(typeof definition.presentResult, 'function')

  const section = activeSection(fake)
  assert.ok(section)
  assert.equal(section.name, 'tool:web_search')
  assert.equal(section.order, 2000)
  assert.equal(section.interpolate, false)
  assert.match(section.retirement, /no longer available/)
  assert.match(section.text({ scope: fake.agent }), /Use the returned source snippets/)
  fake.setWebFetch(true)
  assert.match(section.text({ scope: fake.agent }), /Follow up with web_fetch/)

  await assert.rejects(
    definition.execute({ queries: ['1', '2', '3', '4', '5', '6'] }, execAgent(fake)),
    /at most 5 queries/,
  )
  assert.equal(fetches.length, 0)

  const value = await definition.execute({ queries: ['q'] }, execAgent(fake))
  assert.equal(value.sources[0].url, 'https://messages.example/a')
  assert.equal(value.sources[0].publishedAt, '2026-01-02')
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/messages')
})

test('the endpoint is read from the routed provider profile', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx([], 'http://cpa.internal:8317/v1')
  const fake = createAgent({ model: 'deepseek-flash' })
  const fetches = []
  applyWith(ctx, {}, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  await latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake))
  assert.equal(fetches[0].url, 'http://cpa.internal:8317/v1/messages')
})

test('an explicit baseURL overrides the provider profile', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx([], 'http://cpa.internal:8317/v1')
  const fake = createAgent({ model: 'deepseek-flash' })
  const fetches = []
  applyWith(ctx, { baseURL: 'http://override:1/v1' }, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  await latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake))
  assert.equal(fetches[0].url, 'http://override:1/v1/messages')
})

test('the endpoint is still found when only injection exposes the Loader', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx([], 'http://injected:8317/v1', { injectOnlyLoader: true })
  const fake = createAgent({ model: 'deepseek-flash' })
  const fetches = []
  applyWith(ctx, {}, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  await latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake))
  assert.equal(fetches[0].url, 'http://injected:8317/v1/messages')
})

test('the settings page endpoint lookup uses the injected Loader', async () => {
  const store = createStore({ enabled: true })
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
      if (services.includes('connection')) {
        callback({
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

test('a call with no endpoint or an invalid endpoint fails before the network', async () => {
  for (const [providerBaseURL, pattern] of [[undefined, /no CPA endpoint/], ['ftp://cpa.internal:8317/v1', /invalid CPA endpoint/]]) {
    const store = createStore({ enabled: true })
    const ctx = createCtx([], providerBaseURL)
    const fake = createAgent({ model: 'deepseek-flash' })
    const fetches = []
    applyWith(ctx, {}, depsFor(store, routedFetch(fetches)))
    ctx.events.emit('agent/created', { agent: fake.agent })
    await assert.rejects(latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake)), pattern)
    assert.equal(fetches.length, 0)
  }
})

test('an explicit maxQueries override is advertised and enforced', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ model: 'deepseek-flash' })
  const fetches = []
  applyWith(ctx, { ...CONFIG, maxQueries: 10 }, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  const definition = latestRegistration(fake).definition
  assert.equal(definition.parameters.properties.queries.description, '1–10 search queries; their results are merged.')
  await definition.execute({ queries: Array.from({ length: 10 }, (_, index) => `q${index}`) }, execAgent(fake))
  assert.equal(fetches.length, 1)
})

test('gpt-* defaults to alpha and deepseek-* defaults to the Messages backend', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fetches = []
  const gpt = createAgent({ id: 'session-abc', model: 'gpt-example-large' })
  const deepseek = createAgent({ id: 'session-def', model: 'deepseek-flash' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: gpt.agent })
  ctx.events.emit('agent/created', { agent: deepseek.agent })

  assert.deepEqual(gpt.registrations.map(record => record.definition.name), ['web_search'])
  assert.deepEqual(deepseek.registrations.map(record => record.definition.name), ['web_search'])

  const alphaValue = await latestRegistration(gpt).definition.execute({ queries: ['query'] }, execAgent(gpt))
  assert.equal(alphaValue.sources[0].url, 'https://alpha.example/a')
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/alpha/search')
  const alphaBody = JSON.parse(fetches[0].init.body)
  assert.equal(alphaBody.id, 'abc')
  assert.deepEqual(alphaBody.commands.search_query, [{ q: 'query' }])
  assert.equal(alphaBody.commands.response_length, 'short')

  const deepseekValue = await latestRegistration(deepseek).definition.execute({ queries: ['query'] }, execAgent(deepseek))
  assert.equal(deepseekValue.sources[0].url, 'https://messages.example/a')
  assert.equal(fetches[1].url, 'http://127.0.0.1:8317/v1/messages')
  const messagesBody = JSON.parse(fetches[1].init.body)
  assert.equal(messagesBody.model, 'deepseek-flash')
  assert.deepEqual(messagesBody.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }])
})

test('web_fetch is never registered or replaced', () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ model: 'deepseek-flash' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.deepEqual(fake.registrations.map(record => record.definition.name), ['web_search'])
})

test('a model matching no default rule and an excluded provider stay unmanaged', () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const plain = createAgent({ id: 'session-plain', model: 'claude-3' })
  const excluded = createAgent({ id: 'session-official', provider: 'deepseek-official', model: 'gpt-example-large' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: plain.agent })
  ctx.events.emit('agent/created', { agent: excluded.agent })
  assert.equal(plain.registrations.length, 0)
  assert.equal(excluded.registrations.length, 0)
})

test('provider+model overrides route the call and a managed-to-managed switch keeps the same definition', async () => {
  const overrides = { cpa: { 'gpt-example-large': 'deepseek', 'deepseek-flash': 'alpha' } }
  const store = createStore({ enabled: true, overrides })
  const ctx = createCtx()
  const fake = createAgent({ id: 'session-abc', model: 'gpt-example-large' })
  const fetches = []
  applyWith(ctx, { ...CONFIG, overrides }, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  const first = fake.registrations[0]

  await first.definition.execute({ queries: ['query'] }, execAgent(fake))
  assert.equal(fetches[0].url, 'http://127.0.0.1:8317/v1/messages')

  fake.setRoute('cpa', 'deepseek-flash')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'deepseek-flash' },
  })
  assert.equal(fake.registrations.length, 1)
  assert.equal(first.disposed, false)
  assert.equal(latestRegistration(fake).definition, first.definition)

  await first.definition.execute({ queries: ['query'] }, execAgent(fake))
  assert.equal(fetches[1].url, 'http://127.0.0.1:8317/v1/alpha/search')
  assert.equal(JSON.parse(fetches[1].init.body).id, 'abc')
})

test('route and state changes add and remove the scoped registration and guidance', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ id: 'session-abc', model: 'gpt-example-large' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  const first = fake.registrations[0]
  const firstSection = fake.sections[0]

  fake.setRoute('cpa', 'claude-3')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'request/header',
    data: { header: { config: { provider: 'cpa', model: 'claude-3' } } },
  })
  assert.equal(first.disposed, true)
  assert.equal(firstSection.disposed, true)
  assert.equal(activeSection(fake), undefined)
  assert.equal(firstSection.definition.text({ scope: fake.agent }), '')

  fake.setRoute('cpa', 'deepseek-flash')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'deepseek-flash' },
  })
  assert.equal(fake.registrations.length, 2)
  assert.equal(latestRegistration(fake).disposed, false)
  assert.ok(activeSection(fake))

  await store.save({ enabled: false, overrides: NO_OVERRIDES, headers: {} })
  assert.equal(fake.registrations.every(record => record.disposed), true)
  assert.equal(activeSection(fake), undefined)

  await store.save({ enabled: true, overrides: NO_OVERRIDES, headers: {} })
  assert.ok(latestRegistration(fake))
  assert.ok(activeSection(fake))

  const overrideStore = store
  await overrideStore.save({
    enabled: true,
    overrides: { cpa: { 'deepseek-flash': 'alpha' } },
    headers: {},
  })
  assert.equal(latestRegistration(fake).definition.output.schema.properties.sources.items.required[0], 'url')
})

test('an override can take a previously unmanaged route into management and back', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ id: 'session-abc', model: 'claude-3' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)

  await store.save({ enabled: true, overrides: { cpa: { 'claude-3': 'alpha' } }, headers: {} })
  assert.equal(fake.registrations.length, 1)

  await store.save({ enabled: true, overrides: {}, headers: {} })
  assert.equal(fake.registrations.every(record => record.disposed), true)
  assert.equal(activeSection(fake), undefined)
})

test('agents live at plugin load are tracked; disposal and plugin unload clean up', () => {
  const store = createStore({ enabled: true })
  const live = createAgent({ id: 'session-live', model: 'deepseek-flash' })
  const ctx = createCtx([live.agent])
  const dispose = applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  assert.equal(live.registrations.length, 1)
  const section = live.sections[0]
  ctx.events.emit('agent/disposed', { agent: live.agent })
  assert.equal(live.registrations[0].disposed, true)
  assert.equal(section.disposed, true)

  const another = createAgent({ id: 'session-other', model: 'gpt-example-large' })
  ctx.events.emit('agent/created', { agent: another.agent })
  assert.equal(another.registrations.length, 1)
  dispose()
  assert.equal(another.registrations[0].disposed, true)
  assert.equal(another.sections[0].disposed, true)
})

test('the alpha backend uses the stored session id without the companion, or the companion prefix id', async () => {
  for (const [companionModule, expectedId] of [[null, 'session-abc'], [fakeCompanion(), 'abc']]) {
    const store = createStore({ enabled: true })
    const ctx = createCtx()
    const fake = createAgent({ id: 'session-abc', model: 'gpt-example-large' })
    const fetches = []
    const deps = { ...depsFor(store, routedFetch(fetches)), plainSessionIdModule: companionModule }
    applyWith(ctx, CONFIG, deps)
    ctx.events.emit('agent/created', { agent: fake.agent })
    await latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake))
    assert.equal(JSON.parse(fetches[0].init.body).id, expectedId)
  }
})

test('a failing companion fails the alpha backend instead of using the raw id', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ id: 'session-abc', model: 'gpt-example-large' })
  const broken = {
    ...fakeCompanion(),
    lineageRootFor: () => {
      throw new Error('companion exploded')
    },
  }
  const deps = { ...depsFor(store, routedFetch([])), plainSessionIdModule: broken }
  applyWith(ctx, CONFIG, deps)
  ctx.events.emit('agent/created', { agent: fake.agent })
  await assert.rejects(
    latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake)),
    /companion exploded/,
  )
})

test('a missing CPA credential fails the managed route without falling back', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  ctx.credentials.resolve = async () => {
    throw new Error('missing credential CPA_API_KEY')
  }
  const fake = createAgent({ model: 'gpt-example-large' })
  const fetches = []
  applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  await assert.rejects(
    latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake)),
    /missing credential/,
  )
  assert.equal(fetches.length, 0)
})

test('the alpha backend refuses a request without a session id', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ model: 'gpt-example-large', id: '' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  await assert.rejects(
    latestRegistration(fake).definition.execute({ queries: ['query'] }, {
      agent: { session: { requestContext: () => ({ provider: 'cpa', model: 'gpt-example-large' }) } },
      signal: new AbortController().signal,
    }),
    /requires a live DSH session id/,
  )
})

test('summaryMaxChars bounds the snippet returned to the model', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ model: 'gpt-example-large' })
  const fetchImpl = async () => new Response(JSON.stringify({
    results: [{ url: 'https://alpha.example/long', title: 'Long', snippet: 'abcdefghij' }],
  }), { status: 200 })
  applyWith(ctx, { ...CONFIG, summaryMaxChars: 5 }, depsFor(store, fetchImpl))
  ctx.events.emit('agent/created', { agent: fake.agent })
  const value = await latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake))
  assert.equal(value.sources[0].snippet, 'abcd…')
})

test('a stale managed registration falls back to ctx.web only when state is no longer enabled', async () => {
  const store = createStore({ enabled: true })
  const webCalls = []
  const web = {
    search: async (request, signal) => {
      webCalls.push({ request, hasSignal: signal instanceof AbortSignal })
      return { content: `answer for ${request.query}`, sources: [{ url: `https://web.example/${request.query}` }], truncated: false }
    },
  }
  const ctx = createCtx([], undefined, { web })
  const fake = createAgent({ model: 'deepseek-flash' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  const definition = latestRegistration(fake).definition
  store.get = () => ({ enabled: false, overrides: {}, headers: {} })
  const value = await definition.execute({ queries: ['q1', 'q2'] }, execAgent(fake))
  assert.equal(webCalls.length, 2)
  assert.equal(webCalls[0].request.llmProvider, 'cpa')
  assert.equal(webCalls[0].hasSignal, true)
  assert.match(value.content, /### q1/)
  assert.match(value.content, /answer for q2/)
  assert.deepEqual(value.sources.map(source => source.url), ['https://web.example/q1', 'https://web.example/q2'])
  // The stale official fallback keeps the official ten-query bound.
  const wide = await definition.execute({ queries: Array.from({ length: 6 }, (_, index) => `q${index}`) }, execAgent(fake))
  assert.equal(wide.sources.length, 6)
})

test('a stale official fallback aborts sibling searches and waits for them before failing', async () => {
  const store = createStore({ enabled: true })
  let secondSignal
  let secondSettled = false
  const web = {
    search: async (request, signal) => {
      if (request.query === 'q1') throw new Error('first failure')
      secondSignal = signal
      await new Promise((resolve, reject) => {
        if (signal.aborted) reject(signal.reason)
        else signal.addEventListener('abort', () => resolve(), { once: true })
      })
      secondSettled = true
      return { sources: [], truncated: false }
    },
  }
  const ctx = createCtx([], undefined, { web })
  const fake = createAgent({ model: 'deepseek-flash' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  const definition = latestRegistration(fake).definition
  store.get = () => ({ enabled: false, overrides: {}, headers: {} })
  await assert.rejects(
    definition.execute({ queries: ['q1', 'q2'] }, execAgent(fake)),
    /first failure/,
  )
  assert.equal(secondSignal.aborted, true)
  assert.equal(secondSettled, true)
})

test('PTC-root agents register through the same scoped contract and ignore tools/change', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ id: 'session-ptc', model: 'deepseek-flash', ptcRoot: true })
  const fetches = []
  applyWith(ctx, CONFIG, depsFor(store, routedFetch(fetches)))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  assert.equal(latestRegistration(fake).definition.name, 'web_search')
  ctx.events.emit('tools/change')
  assert.equal(fake.registrations.length, 1)
  assert.equal(fake.registrations[0].disposed, false)
  const value = await latestRegistration(fake).definition.execute({ queries: ['query'] }, execAgent(fake))
  assert.equal(value.sources[0].url, 'https://messages.example/a')
  assert.equal(fetches.length, 1)
})

test('agent/status re-syncs a route selected before the status event', () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ model: 'claude-3' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 0)
  fake.setRoute('cpa', 'gpt-example-large')
  ctx.events.emit('agent/status', { agent: fake.agent, status: 'running' })
  assert.equal(fake.registrations.length, 1)
  ctx.events.emit('agent/status', { agent: fake.agent, status: 'running' })
  assert.equal(fake.registrations.length, 1)
})

test('a route or state change while running is applied at the next status transition', async () => {
  const store = createStore({ enabled: true })
  const ctx = createCtx()
  const fake = createAgent({ id: 'session-running', model: 'gpt-example-large' })
  applyWith(ctx, CONFIG, depsFor(store, routedFetch([])))
  ctx.events.emit('agent/created', { agent: fake.agent })
  assert.equal(fake.registrations.length, 1)
  const record = fake.registrations[0]
  fake.setStatus('running')
  ctx.events.emit('agent/status', { agent: fake.agent, status: 'running' })

  fake.setRoute('cpa', 'claude-3')
  ctx.events.emit('session/event', { id: fake.agent.id }, {
    type: 'model/selection',
    data: { provider: 'cpa', model: 'claude-3' },
  })
  // The active step keeps its captured registration.
  assert.equal(record.disposed, false)
  assert.equal(activeSection(fake) !== undefined, true)

  fake.setStatus('idle')
  ctx.events.emit('agent/status', { agent: fake.agent, status: 'idle' })
  assert.equal(record.disposed, true)
  assert.equal(activeSection(fake), undefined)
})
