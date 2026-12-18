import test from 'node:test'
import assert from 'node:assert/strict'
import {
  alphaEndpoint,
  backendFor,
  buildAlphaBody,
  buildMessagesBody,
  cleanAlphaAnswer,
  COMPANION_PACKAGE,
  companionInstalled,
  hasApiKey,
  messagesEndpoint,
  parseAlphaResponse,
  parseMessagesResponse,
  parseQueries,
  baseURLSource,
  providerBaseURL,
  providerBaseURLLookup,
  resolveApiKey,
  resolveBaseURL,
  resolveConfig,
  readTurnContext,
  resolveProviderSessionId,
  turnIdFor,
  buildWebSearchDefinition,
  runAlphaSearch,
  runMessagesSearch,
} from '../lib.js'

function alphaResponse(overrides = {}) {
  return {
    output: 'answer',
    results: [
      { url: 'https://example.com/a', title: 'A', snippet: 'first' },
      { url: 'https://example.com/b', title: 'B', snippet: 'second' },
    ],
    encrypted_output: 'ignored',
    ...overrides,
  }
}

function messagesResponse(overrides = {}) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'deepseek-flash',
    stop_reason: 'end_turn',
    content: [
      { type: 'thinking', thinking: '...' },
      { type: 'server_tool_use', id: 'call_1', name: 'web_search', input: { query: 'x' } },
      {
        type: 'web_search_tool_result',
        tool_use_id: 'call_1',
        content: [
          { type: 'web_search_result', title: 'A', url: 'https://example.com/a', snippet: 'first', page_age: '2026-01-02' },
          { type: 'web_search_result', title: 'B', url: 'https://example.com/b', snippet: '', site_name: 'Example' },
          { type: 'web_search_result', title: 'duplicate', url: 'https://example.com/a' },
          { type: 'web_search_result', title: 'no url', url: '' },
        ],
      },
      {
        type: 'text',
        text: 'Here are the results.',
        citations: [
          { type: 'web_search_result_location', url: 'https://example.com/b', title: 'B', cited_text: 'citation excerpt' },
        ],
      },
    ],
    usage: { server_tool_use: { web_search_requests: 1 } },
    ...overrides,
  }
}

test('alphaEndpoint appends the endpoint exactly once', () => {
  assert.equal(alphaEndpoint('http://127.0.0.1:8317/v1'), 'http://127.0.0.1:8317/v1/alpha/search')
  assert.equal(alphaEndpoint('http://127.0.0.1:8317/v1/'), 'http://127.0.0.1:8317/v1/alpha/search')
  assert.equal(alphaEndpoint('http://127.0.0.1:8317/v1/alpha/search'), 'http://127.0.0.1:8317/v1/alpha/search')
  assert.equal(alphaEndpoint('http://127.0.0.1:8317'), 'http://127.0.0.1:8317/v1/alpha/search')
})

test('messagesEndpoint appends the endpoint exactly once', () => {
  assert.equal(messagesEndpoint('http://127.0.0.1:8317/v1'), 'http://127.0.0.1:8317/v1/messages')
  assert.equal(messagesEndpoint('http://127.0.0.1:8317/v1/'), 'http://127.0.0.1:8317/v1/messages')
  assert.equal(messagesEndpoint('http://127.0.0.1:8317/v1/messages'), 'http://127.0.0.1:8317/v1/messages')
  assert.equal(messagesEndpoint('http://127.0.0.1:8317'), 'http://127.0.0.1:8317/v1/messages')
})

test('backendFor classifies by model prefix and honors provider+model overrides', () => {
  // No override: gpt-* -> alpha, deepseek-* -> deepseek, everything else unmanaged.
  assert.equal(backendFor('cpa', 'gpt-example-large', {}), 'alpha')
  assert.equal(backendFor('cpa', 'gpt-example-small', {}), 'alpha')
  assert.equal(backendFor('cpa', 'deepseek-flash', {}), 'deepseek')
  assert.equal(backendFor('cpa', 'claude-3', {}), undefined)
  assert.equal(backendFor('cpa', 'gpt-example-large', null), 'alpha')
  assert.equal(backendFor('', 'gpt-example-large', {}), undefined)
  // An override replaces the default for that provider/model pair only.
  const overrides = { cpa: { 'gpt-example-large': 'deepseek', 'deepseek-flash': 'alpha' } }
  assert.equal(backendFor('cpa', 'gpt-example-large', overrides), 'deepseek')
  assert.equal(backendFor('cpa', 'deepseek-flash', overrides), 'alpha')
  assert.equal(backendFor('cpa', 'gpt-example-small', overrides), 'alpha')
  assert.equal(backendFor('other', 'gpt-example-large', overrides), 'alpha')
  assert.equal(backendFor('cpa', 'gpt-example-large', { cpa: { 'gpt-example-large': 'bogus' } }), 'alpha')
})

test('backendFor never manages a first-party provider', () => {
  const excluded = ['deepseek-official', 'deepseek-account']
  assert.equal(backendFor('deepseek-official', 'deepseek-flash', {}, excluded), undefined)
  assert.equal(backendFor('deepseek-account', 'gpt-example-large', {}, excluded), undefined)
  // An explicit override cannot opt an excluded provider back in.
  assert.equal(backendFor('deepseek-official', 'gpt-example-large', { 'deepseek-official': { 'gpt-example-large': 'alpha' } }, excluded), undefined)
  assert.equal(backendFor('cpa', 'deepseek-flash', {}, excluded), 'deepseek')
  // An empty list disables the filter on purpose.
  assert.equal(backendFor('deepseek-official', 'deepseek-flash', {}, []), 'deepseek')
})

test('query and result bounds default to the cost-aware values', () => {
  const config = resolveConfig({})
  assert.equal(config.maxQueries, 5)
  assert.equal(config.maxResults, 15)
  // An explicit value is still honoured up to the official ceiling.
  assert.equal(resolveConfig({ maxQueries: 10 }).maxQueries, 10)
  assert.throws(() => resolveConfig({ maxQueries: 11 }), /maxQueries/)
})

test('buildWebSearchDefinition mirrors the DSH 0.3 web_search contract with the configured query bound', () => {
  const config = resolveConfig({ baseURL: 'http://cpa.internal:8317/v1' })
  const definition = buildWebSearchDefinition(config, async () => ({ sources: [], truncated: false }))
  assert.equal(definition.name, 'web_search')
  assert.equal(definition.description, 'Search the web for current information. Returns an optional summary answer and a list of source URLs.')
  assert.equal(definition.host, 'independent')
  assert.equal(definition.timeoutMs, 90000)
  assert.equal(definition.isConcurrencySafe({ queries: ['a'] }), true)
  assert.equal(definition.isConcurrencySafe({ queries: ['a', 1] }), false)
  assert.equal(definition.isConcurrencySafe({ queries: 'a' }), false)
  assert.deepEqual(definition.parameters, {
    type: 'object',
    properties: {
      queries: {
        type: 'array',
        description: '1–5 search queries; their results are merged.',
        items: { type: 'string' },
      },
    },
    required: ['queries'],
  })
  assert.deepEqual(definition.output.schema.required, ['sources', 'truncated'])
  assert.equal(definition.output.schema.properties.sources.items.required[0], 'url')
  assert.equal(
    buildWebSearchDefinition(resolveConfig({ maxQueries: 10 }), definition.execute)
      .parameters.properties.queries.description,
    '1–10 search queries; their results are merged.',
  )
  const value = {
    content: 'answer text',
    sources: [
      { url: 'https://example.com/a', title: 'A', snippet: 'short', summary: 'longer summary', publishedAt: '2026-01-02' },
      { url: 'https://example.com/b' },
    ],
    truncated: true,
  }
  const text = definition.output.render({ queries: ['q'] }, value)[0].text
  assert.match(text, /^External web content follows\./)
  assert.match(text, /answer text/)
  assert.match(text, /- \[A\]\(https:\/\/example\.com\/a\) — longer summary \(2026-01-02\)/)
  assert.match(text, /https:\/\/example\.com\/b/)
  assert.match(text, /Showing the first 2 sources/)
  assert.match(text, /Cite the relevant URLs above/)
  assert.deepEqual(definition.output.presentationMeta({ queries: ['q'] }, value), {
    sources: [
      { url: 'https://example.com/a', title: 'A', snippet: 'short', publishedAt: '2026-01-02' },
      { url: 'https://example.com/b' },
    ],
    truncated: true,
    answer: 'answer text',
  })
  assert.deepEqual(definition.presentCall({ queries: ['a', 'b'] }), {
    card: 'generic', title: 'a, b', kind: 'search', rawInput: 'a, b',
  })
  assert.equal(definition.presentCall({ queries: ['a', 1] }), undefined)
  assert.deepEqual(definition.presentResult({ queries: ['a'] }, {
    isError: false,
    meta: { sources: [{ url: 'https://example.com/a', title: 'A' }], truncated: false, answer: 'answer' },
  }), {
    card: 'web',
    kind: 'search',
    title: 'a',
    sources: [{ url: 'https://example.com/a', title: 'A' }],
    truncated: false,
    answer: 'answer',
  })
  assert.equal(definition.presentResult({ queries: ['a'] }, {
    isError: false,
    meta: { sources: [], truncated: 'no' },
  }), undefined)
})

test('resolveConfig reads overrides and has no legacy route or mode fields', () => {
  assert.deepEqual(resolveConfig({}).overrides, {})
  assert.deepEqual(resolveConfig({
    overrides: { cpa: { 'gpt-example-large': 'alpha', 'deepseek-flash': 'deepseek' } },
  }).overrides, {
    cpa: { 'gpt-example-large': 'alpha', 'deepseek-flash': 'deepseek' },
  })
  assert.throws(
    () => resolveConfig({ overrides: { cpa: { 'deepseek-flash': 'messages' } } }),
    /must be one of alpha, deepseek/,
  )
  assert.deepEqual(
    resolveConfig({ routes: { cpa: { 'deepseek-flash': 'deepseek' } } }).overrides,
    {},
  )
  const config = resolveConfig({})
  assert.deepEqual(config.excludeProviders, ['deepseek-official', 'deepseek-account'])
  assert.deepEqual(resolveConfig({ excludeProviders: [] }).excludeProviders, [])
  assert.deepEqual(
    resolveConfig({ excludeProviders: [' cpa-official ', 'cpa-official', ''] }).excludeProviders,
    ['cpa-official'],
  )
  assert.throws(() => resolveConfig({ excludeProviders: 'cpa' }), /must be an array/)
  assert.equal('sessionIdMode' in config, false)
  assert.equal('forkLineagePath' in config, false)
  assert.equal('defaultHeaders' in config, false)
  assert.equal(config.messagesUserAgent, 'dsh-cpa-web-search/0.2.1')
  // Empty means the routed provider's own profile supplies the endpoint.
  assert.equal(config.baseURL, '')
  assert.equal(resolveConfig({ baseURL: '' }).baseURL, '')
  // An explicit override is still validated as an http(s) origin.
  assert.throws(() => resolveConfig({ baseURL: 'ftp://cpa/v1' }), /http or https/)
  assert.throws(() => resolveConfig({ baseURL: 'http://cpa/v1?x=1' }), /query or fragment/)
  assert.throws(() => resolveConfig({ baseURL: 'not a url' }), /absolute http or https URL/)
  assert.deepEqual(config.headers, {})
})

test('resolveConfig rejects a messagesUserAgent carrying header-breaking characters', () => {
  assert.throws(
    () => resolveConfig({ messagesUserAgent: 'dsh-cpa-web-search/0.2.1\r\nX-Injected: 1' }),
    /messagesUserAgent is invalid/,
  )
  // The empty string stays valid: it suppresses the header.
  assert.equal(resolveConfig({ messagesUserAgent: '' }).messagesUserAgent, '')
})

test('resolveProviderSessionId uses the companion config from the Loader row', async () => {
  const seenPaths = []
  const companion = {
    resolvePrefixes: config => config.prefixes,
    resolveShareSeededRoot: () => true,
    resolveShareForkLineage: () => true,
    resolveExcludedProviders: config => new Set(config['exclude-providers'] ?? []),
    defaultLineagePath: () => '/tmp/default-lineage.json',
    readLineage: path => {
      seenPaths.push(path)
      return new Map([['chat-leaf', 'chat-root']])
    },
    lineageParentOf: () => undefined,
    lineageRootFor: (sessions, graph, id) => {
      let current = id
      let moved = false
      while (graph.has(current)) {
        current = graph.get(current)
        moved = true
      }
      return moved ? current : undefined
    },
    rootSessionId: () => undefined,
  }
  const loader = {
    entries: () => [{
      options: {
        name: COMPANION_PACKAGE,
        config: {
          prefixes: ['chat-'],
          'fork-lineage-path': '/tmp/custom-lineage.json',
          'exclude-providers': ['excluded-cpa'],
        },
      },
      fiber: { state: 2 },
    }],
  }
  const config = resolveConfig({})
  assert.equal(
    await resolveProviderSessionId({}, { id: 'chat-leaf' }, config, {
      plainSessionIdModule: companion,
      loader,
      provider: 'cpa',
    }),
    'root',
  )
  assert.deepEqual(seenPaths, ['/tmp/custom-lineage.json'])
  // An excluded provider keeps the stored id, just as the companion does.
  assert.equal(
    await resolveProviderSessionId({}, { id: 'chat-leaf' }, config, {
      plainSessionIdModule: companion,
      loader,
      provider: 'excluded-cpa',
    }),
    'chat-leaf',
  )
})

test('resolveProviderSessionId strips the prefix through the companion', async () => {
  const companion = {
    resolvePrefixes: config => config.prefixes,
    defaultLineagePath: () => '/tmp/lineage.json',
    readLineage: () => new Map(),
    lineageParentOf: () => undefined,
    lineageRootFor: () => undefined,
    rootSessionId: () => undefined,
  }
  assert.equal(
    await resolveProviderSessionId({}, { id: 'session-abc' }, resolveConfig({}), { plainSessionIdModule: companion }),
    'abc',
  )
})

test('resolveProviderSessionId uses the stored id when no active companion is present', async () => {
  const config = resolveConfig({})
  // No companion module: the model request keeps the stored DSH id, so alpha does too.
  assert.equal(
    await resolveProviderSessionId({}, { id: 'session-abc' }, config, { plainSessionIdModule: null }),
    'session-abc',
  )
  const usable = {
    resolvePrefixes: config => config.prefixes,
    defaultLineagePath: () => '/tmp/lineage.json',
    readLineage: () => new Map(),
    lineageParentOf: () => undefined,
    lineageRootFor: () => undefined,
    rootSessionId: () => undefined,
  }
  const inactiveLoader = {
    loader: {
      entries: () => [{
        options: { name: COMPANION_PACKAGE, config: {} },
        disabled: true,
        fiber: { state: 4 },
      }],
    },
  }
  // An installed but inactive companion does not rewrite model requests either.
  assert.equal(
    await resolveProviderSessionId({}, { id: 'session-abc' }, config, {
      plainSessionIdModule: usable,
      ...inactiveLoader,
    }),
    'session-abc',
  )
  const broken = {
    ...usable,
    lineageRootFor: () => {
      throw new Error('lineage graph is broken')
    },
  }
  // A failing active companion is still reported instead of silently diverging.
  await assert.rejects(
    resolveProviderSessionId({}, { id: 'session-abc' }, config, { plainSessionIdModule: broken }),
    /lineage graph is broken/,
  )
})

test('buildAlphaBody reuses the session id and model and keeps the alpha shape', () => {
  const body = buildAlphaBody({
    sessionId: '01900000-0000-7000-8000-000000000000',
    model: 'gpt-example-large',
    queries: ['one', 'two'],
    responseLength: 'short',
    maxOutputTokens: 1234,
  })
  assert.equal(body.id, '01900000-0000-7000-8000-000000000000')
  assert.equal(body.model, 'gpt-example-large')
  assert.deepEqual(body.commands.search_query, [{ q: 'one' }, { q: 'two' }])
  assert.equal(body.commands.response_length, 'short')
  assert.equal(body.settings.external_web_access, true)
  assert.equal(body.max_output_tokens, 1234)
  assert.equal(body.input[0].content[0].text, 'one\ntwo')
  assert.equal('internal_chat_message_metadata_passthrough' in body.input[0], false)
})

test('buildAlphaBody carries the human prompt and turn metadata', () => {
  const turn = {
    turn: 4,
    turnId: '01900000-0000-7000-8000-000000000001',
    turnStartedAt: 1700000000000,
    createdAt: 1700000000,
    userText: 'what changed in the federal funds rate this year',
  }
  const body = buildAlphaBody({
    sessionId: '01900000-0000-7000-8000-000000000000',
    model: 'gpt-example-large',
    queries: ['fed hike december 2026'],
    responseLength: 'short',
    maxOutputTokens: 10000,
    turn,
  })
  assert.equal(body.input[0].content[0].text, turn.userText)
  assert.deepEqual(body.commands.search_query, [{ q: 'fed hike december 2026' }])
  assert.deepEqual(body.input[0].internal_chat_message_metadata_passthrough, {
    turn_id: turn.turnId,
    create_time: turn.createdAt,
    content_item_kinds: ['user.text'],
    content_item_metadata: [{ provenance: { type: 'user' } }],
  })
})

test('readTurnContext reads the latest human prompt and ignores injected context', () => {
  const session = {
    id: 'session-abc',
    snapshotEvents: () => [
      { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
      { type: 'user/message', seq: 1, time: 1100, data: { id: 'm1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'old prompt' }] } },
      { type: 'turn/start', seq: 2, time: 2000, data: { turn: 2 } },
      { type: 'user/message', seq: 3, time: 2100, data: { id: 'm2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'new prompt' }] } },
      { type: 'user/message', seq: 4, time: 2200, data: { id: 'm3', role: 'user', source: { kind: 'skill' }, content: [{ type: 'text', text: 'skill notice' }] } },
    ],
  }
  const turn = readTurnContext(session)
  assert.equal(turn.turn, 2)
  assert.equal(turn.userText, 'new prompt')
  assert.equal(turn.createdAt, 2.1)
  assert.equal(turn.turnStartedAt, 2000)
  assert.match(turn.turnId, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(readTurnContext({ id: 'x', snapshotEvents: () => [] }), undefined)
  assert.equal(readTurnContext({ id: 'x', snapshotEvents: () => [{ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }] }), undefined)
  assert.equal(readTurnContext(undefined), undefined)
})

test('turnIdFor is stable for one turn and distinct across turns', () => {
  const first = turnIdFor('session-abc', 3)
  assert.equal(first, turnIdFor('session-abc', 3))
  assert.notEqual(first, turnIdFor('session-abc', 4))
  assert.notEqual(first, turnIdFor('session-abd', 3))
})

test('buildMessagesBody carries the native web_search tool and the route model', () => {
  const body = buildMessagesBody({
    model: 'deepseek-flash',
    queries: ['one', 'two'],
    maxTokens: 4096,
    maxUses: 5,
  })
  assert.equal(body.model, 'deepseek-flash')
  assert.equal(body.max_tokens, 4096)
  assert.deepEqual(body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }])
  assert.deepEqual(body.thinking, { type: 'disabled' })
  assert.match(body.messages[0].content[0].text, /one/)
  assert.match(body.messages[0].content[0].text, /two/)
})

test('buildMessagesBody raises max_uses to cover every requested query', () => {
  // A request for more queries than the configured max_uses must still search
  // all of them: max_uses bounds searches per request, so 8 queries under a
  // limit of 5 would silently drop 3.
  const many = buildMessagesBody({
    model: 'deepseek-flash',
    queries: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    maxTokens: 8192,
    maxUses: 5,
  })
  assert.equal(many.tools[0].max_uses, 8)
  // Fewer queries than the limit keeps the configured value.
  const few = buildMessagesBody({ model: 'm', queries: ['a', 'b'], maxTokens: 8192, maxUses: 5 })
  assert.equal(few.tools[0].max_uses, 5)
})

test('parseAlphaResponse maps, deduplicates, bounds, and cleans results', () => {
  const payload = {
    output: 'A \uE200cite\uE202turn1\uE201 [wordlim: 100]  B',
    results: [
      { url: 'https://example.com/a', title: ' A ', snippet: ' first ' },
      { url: 'https://example.com/a', title: 'duplicate' },
      { url: 'https://example.com/b', title: 'B', snippet: 'second' },
      { url: '' },
      { url: 'https://example.com/c', title: 'C' },
    ],
  }
  const result = parseAlphaResponse(payload, { maxResults: 2, includeAnswer: true, answerMaxChars: 100 })
  assert.equal(result.sources.length, 2)
  assert.equal(result.truncated, true)
  assert.equal(result.sources[0].url, 'https://example.com/a')
  assert.equal(result.sources[0].title, 'A')
  assert.equal(result.sources[0].snippet, 'first')
  assert.equal(result.content, 'A B')
})

test('parseAlphaResponse omits the answer unless enabled', () => {
  const result = parseAlphaResponse(alphaResponse(), { maxResults: 10, includeAnswer: false, answerMaxChars: 100 })
  assert.equal(result.content, undefined)
  assert.equal(result.truncated, false)
})

test('cleanAlphaAnswer removes citation controls and word limits', () => {
  assert.equal(cleanAlphaAnswer('a \uE200cite\uE202x\uE201 [wordlim: 200] b'), 'a b')
  assert.equal(cleanAlphaAnswer('   '), undefined)
})

test('parseMessagesResponse reads native search blocks, page_age, and citation snippets', () => {
  const result = parseMessagesResponse(messagesResponse(), {
    maxResults: 10,
    includeAnswer: false,
    answerMaxChars: 100,
  })
  assert.equal(result.sources.length, 2)
  assert.equal(result.truncated, false)
  assert.equal(result.sources[0].url, 'https://example.com/a')
  assert.equal(result.sources[0].snippet, 'first')
  assert.equal(result.sources[0].publishedAt, '2026-01-02')
  assert.equal(result.sources[1].url, 'https://example.com/b')
  // Empty snippet falls back to the text-block citation excerpt.
  assert.equal(result.sources[1].snippet, 'citation excerpt')
  assert.equal(result.content, undefined)
})

test('parseMessagesResponse bounds results and can include the answer text', () => {
  const result = parseMessagesResponse(messagesResponse(), {
    maxResults: 1,
    includeAnswer: true,
    answerMaxChars: 100,
  })
  assert.equal(result.sources.length, 1)
  assert.equal(result.truncated, true)
  assert.equal(result.content, 'Here are the results.')
})

test('parseMessagesResponse tolerates a turn without search results', () => {
  const result = parseMessagesResponse({
    content: [{ type: 'text', text: 'No search needed.' }],
  }, { maxResults: 10, includeAnswer: false, answerMaxChars: 100 })
  assert.deepEqual(result.sources, [])
  assert.equal(result.truncated, false)
})

test('parseMessagesResponse rejects a non-object or a missing content array', () => {
  assert.throws(() => parseMessagesResponse(null, { maxResults: 10 }), /non-object/)
  assert.throws(() => parseMessagesResponse({}, { maxResults: 10 }), /missing content/)
})

test('parseMessagesResponse reports a web_search_tool_result_error instead of an empty result', () => {
  const options = { maxResults: 10, includeAnswer: false, answerMaxChars: 100 }
  assert.throws(() => parseMessagesResponse({
    content: [{
      type: 'web_search_tool_result',
      tool_use_id: 'call_1',
      content: { type: 'web_search_tool_result_error', error_code: 'unavailable' },
    }],
  }, options), /CPA messages search failed: unavailable/)
  assert.throws(() => parseMessagesResponse({
    content: [{
      type: 'web_search_tool_result',
      tool_use_id: 'call_1',
      content: [{ type: 'web_search_tool_result_error', error_code: 'too_many_requests' }],
    }],
  }, options), /CPA messages search failed: too_many_requests/)
})

/** One native search block: DeepSeek answers each query with its own block. */
function searchBlock(query, urls) {
  return {
    type: 'web_search_tool_result',
    tool_use_id: `call_${query}`,
    content: urls.map((url, index) => ({
      type: 'web_search_result',
      title: `${query} #${index}`,
      url,
      snippet: `snippet for ${url}`,
    })),
  }
}

test('parseMessagesResponse interleaves blocks so every query contributes', () => {
  // Regression: a first block with a full page of hits must not consume the
  // whole budget, leaving the second and third queries with no sources.
  const payload = {
    content: [
      searchBlock('q1', ['https://a.example/1', 'https://a.example/2', 'https://a.example/3', 'https://a.example/4']),
      searchBlock('q2', ['https://b.example/1', 'https://b.example/2', 'https://b.example/3']),
      searchBlock('q3', ['https://c.example/1', 'https://c.example/2']),
    ],
  }
  const result = parseMessagesResponse(payload, { maxResults: 9, includeAnswer: false, answerMaxChars: 100 })
  assert.equal(result.truncated, false)
  // Rank round-robin: q1/1, q2/1, q3/1, q1/2, q2/2, q3/2, q1/3, q2/3, q1/4
  assert.deepEqual(result.sources.map(source => source.url), [
    'https://a.example/1', 'https://b.example/1', 'https://c.example/1',
    'https://a.example/2', 'https://b.example/2', 'https://c.example/2',
    'https://a.example/3', 'https://b.example/3',
    'https://a.example/4',
  ])
})

test('parseMessagesResponse flags truncation only for a source the cap dropped', () => {
  const twoQueries = {
    content: [
      searchBlock('q1', ['https://a.example/1', 'https://a.example/2']),
      searchBlock('q2', ['https://b.example/1']),
    ],
  }
  // Exactly enough room for every unique source.
  const exact = parseMessagesResponse(twoQueries, { maxResults: 3, includeAnswer: false, answerMaxChars: 100 })
  assert.equal(exact.sources.length, 3)
  assert.equal(exact.truncated, false)
  // One slot short: the fourth unique source is what makes it truncated.
  const short = parseMessagesResponse(twoQueries, { maxResults: 2, includeAnswer: false, answerMaxChars: 100 })
  assert.equal(short.sources.length, 2)
  assert.equal(short.truncated, true)
})

test('parseMessagesResponse dedupes a trailing citation anchor but keeps the first URL', () => {
  const payload = {
    content: [
      searchBlock('q1', ['https://example.com/page#1', 'https://example.com/page#3', 'https://example.com/other#1']),
    ],
  }
  const result = parseMessagesResponse(payload, { maxResults: 10, includeAnswer: false, answerMaxChars: 100 })
  assert.deepEqual(result.sources.map(source => source.url), [
    'https://example.com/page#1',
    'https://example.com/other#1',
  ])
})

test('parseMessagesResponse dedupes an anchor across blocks and spends the freed slot', () => {
  // The same page arrives from two queries with different anchors; the slot it
  // frees must go to the next ranked source instead of being wasted.
  const payload = {
    content: [
      searchBlock('q1', ['https://example.com/page#1', 'https://a.example/2']),
      searchBlock('q2', ['https://example.com/page#3', 'https://b.example/2']),
    ],
  }
  const result = parseMessagesResponse(payload, { maxResults: 3, includeAnswer: false, answerMaxChars: 100 })
  assert.deepEqual(result.sources.map(source => source.url), [
    'https://example.com/page#1',
    'https://a.example/2',
    'https://b.example/2',
  ])
  assert.equal(result.truncated, false)
})

test('parseMessagesResponse reports a token-capped stream as truncated', () => {
  // The stream was cut at max_tokens, so result blocks that would have ranked
  // in may be missing even though nothing was dropped by the source cap.
  const payload = {
    stop_reason: 'max_tokens',
    content: [searchBlock('q1', ['https://a.example/1'])],
  }
  const result = parseMessagesResponse(payload, { maxResults: 10, includeAnswer: false, answerMaxChars: 100 })
  assert.equal(result.sources.length, 1)
  assert.equal(result.truncated, true)
  // A normal end_turn turn with room to spare stays clean.
  const normal = { stop_reason: 'end_turn', content: [searchBlock('q1', ['https://a.example/1'])] }
  assert.equal(parseMessagesResponse(normal, { maxResults: 10, includeAnswer: false, answerMaxChars: 100 }).truncated, false)
})

test('parseQueries validates, trims, deduplicates, and bounds', () => {
  assert.deepEqual(parseQueries({ queries: [' a ', 'a', 'b'] }, 10), ['a', 'b'])
  assert.throws(() => parseQueries({}, 10), /at least one/)
  assert.throws(() => parseQueries({ queries: ['a', 'b'] }, 1), /at most 1 query/)
  assert.throws(() => parseQueries({ queries: ['a', ' '] }, 10), /non-empty/)
})

test('resolveApiKey reads the DSH credential service only', async () => {
  const ctx = { credentials: { resolve: async () => ({ value: ' sk-test ' }) } }
  assert.equal(await resolveApiKey(ctx, 'CPA_API_KEY'), ' sk-test ')
  // No process-environment fallback: the CPA provider already stores the value
  // in the credential service.
  await assert.rejects(resolveApiKey({}, 'CPA_API_KEY'), /credential service is not available/)
  const missing = { credentials: { resolve: async () => undefined } }
  await assert.rejects(resolveApiKey(missing, 'CPA_API_KEY'), /missing credential/)
})

test('hasApiKey checks presence without reading the value', async () => {
  assert.equal(await hasApiKey({ credentials: { describe: async () => ({ configured: true }) } }, 'X'), true)
  assert.equal(await hasApiKey({ credentials: { describe: async () => ({ configured: false }) } }, 'X'), false)
  assert.equal(await hasApiKey({}, 'X'), false)
})

test('companionInstalled reports a usable companion module', async () => {
  const usable = {
    lineageRootFor: () => undefined,
    readLineage: () => new Map(),
    lineageParentOf: () => undefined,
  }
  assert.equal(await companionInstalled({}, { plainSessionIdModule: usable }), true)
  assert.equal(await companionInstalled({}, { plainSessionIdModule: null }), false)
  assert.equal(await companionInstalled({}, { plainSessionIdModule: {} }), false)
})

test('companionInstalled requires the companion Loader row to be enabled and active', async () => {
  const usable = {
    lineageRootFor: () => undefined,
    readLineage: () => new Map(),
    lineageParentOf: () => undefined,
  }
  const loaderWith = entries => ({ loader: { entries: () => entries } })
  const active = {
    options: { name: COMPANION_PACKAGE, config: {} },
    fiber: { state: 2 },
  }
  assert.equal(await companionInstalled({}, {
    plainSessionIdModule: usable,
    ...loaderWith([active]),
  }), true)
  assert.equal(await companionInstalled({}, {
    plainSessionIdModule: usable,
    ...loaderWith([{ ...active, disabled: true }]),
  }), false)
  assert.equal(await companionInstalled({}, {
    plainSessionIdModule: usable,
    ...loaderWith([{ ...active, fiber: { state: 4 } }]),
  }), false)
  // A Loader without a companion row means the plugin is not active there.
  assert.equal(await companionInstalled({}, {
    plainSessionIdModule: usable,
    ...loaderWith([]),
  }), false)
})

test('providerBaseURL reads the routed provider from its own profile entry', () => {
  const ctx = {
    get: name => name === 'loader'
      ? {
          entries: () => [
            { options: { name: 'some-other-plugin', config: {} } },
            { options: { name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { cpa: { baseURL: ' http://cpa.internal:8317/v1 ' } } } } },
          ],
        }
      : undefined,
  }
  assert.equal(providerBaseURL(ctx, 'cpa'), 'http://cpa.internal:8317/v1')
  assert.equal(providerBaseURL(ctx, 'missing'), '')
  assert.equal(providerBaseURL(ctx, ''), '')
  // Without a Loader, or with a broken one, the lookup is simply empty.
  assert.equal(providerBaseURL({}, 'cpa'), '')
  assert.equal(providerBaseURL({ get: () => ({ entries: () => { throw new Error('offline') } }) }, 'cpa'), '')
  // A context exposing the Loader directly still resolves it.
  assert.equal(providerBaseURL({
    loader: { entries: () => [{ options: { config: { providers: { cpa: { baseURL: 'http://direct:1/v1' } } } } }] },
  }, 'cpa'), 'http://direct:1/v1')
})

test('baseURLSource reports where the endpoint came from', () => {
  const ctx = {
    get: name => name === 'loader'
      ? { entries: () => [{ options: { config: { providers: { cpa: { baseURL: 'http://cpa.internal:8317/v1' } } } } }] }
      : undefined,
  }
  assert.deepEqual(baseURLSource(ctx, { baseURL: 'http://override:1/v1' }, 'cpa'), {
    baseURL: 'http://override:1/v1',
    source: 'config',
    reason: 'ok',
  })
  assert.deepEqual(baseURLSource(ctx, { baseURL: '' }, 'cpa'), {
    baseURL: 'http://cpa.internal:8317/v1',
    source: 'provider',
    reason: 'ok',
  })
  // The reason says why a lookup failed, so the page can explain itself.
  assert.deepEqual(baseURLSource({}, { baseURL: '' }, 'cpa'), {
    baseURL: '',
    source: '',
    reason: 'no-loader',
  })
})

test('providerBaseURLLookup distinguishes the ways an endpoint can be missing', () => {
  const loaderWith = providers => ({
    get: name => name === 'loader' ? { entries: () => [{ options: { config: { providers } } }] } : undefined,
  })
  assert.deepEqual(providerBaseURLLookup(loaderWith({ cpa: { baseURL: 'http://cpa:1/v1' } }), 'cpa'), { baseURL: 'http://cpa:1/v1', reason: 'ok' })
  assert.deepEqual(providerBaseURLLookup(loaderWith({ cpa: {} }), 'cpa'), { baseURL: '', reason: 'no-baseurl' })
  assert.deepEqual(providerBaseURLLookup(loaderWith({ cpa: { baseURL: 'ftp://cpa/v1' } }), 'cpa'), { baseURL: '', reason: 'invalid-baseurl' })
  assert.deepEqual(providerBaseURLLookup(loaderWith({ cpa: { baseURL: 'http://cpa/v1?x=1' } }), 'cpa'), { baseURL: '', reason: 'invalid-baseurl' })
  assert.deepEqual(providerBaseURLLookup(loaderWith({ cpa: { baseURL: 'not a url' } }), 'cpa'), { baseURL: '', reason: 'invalid-baseurl' })
  assert.deepEqual(providerBaseURLLookup(loaderWith({ other: { baseURL: 'http://x:1/v1' } }), 'cpa'), { baseURL: '', reason: 'no-entry' })
  assert.deepEqual(providerBaseURLLookup({}, 'cpa'), { baseURL: '', reason: 'no-loader' })
  assert.deepEqual(providerBaseURLLookup({}, ''), { baseURL: '', reason: 'no-entry' })
})

test('resolveBaseURL prefers the explicit config and explains a miss', () => {
  const ctx = {
    get: name => name === 'loader'
      ? { entries: () => [{ options: { config: { providers: { cpa: { baseURL: 'http://cpa.internal:8317/v1' } } } } }] }
      : undefined,
  }
  assert.equal(resolveBaseURL(ctx, { baseURL: 'http://override:1/v1' }, 'cpa'), 'http://override:1/v1')
  assert.equal(resolveBaseURL(ctx, { baseURL: '' }, 'cpa'), 'http://cpa.internal:8317/v1')
  assert.throws(() => resolveBaseURL({}, { baseURL: '' }, 'cpa'), /no CPA endpoint for provider "cpa"/)
  const invalid = {
    get: name => name === 'loader'
      ? { entries: () => [{ options: { config: { providers: { cpa: { baseURL: 'ftp://cpa.internal:8317/v1' } } } } }] }
      : undefined,
  }
  assert.throws(() => resolveBaseURL(invalid, { baseURL: '' }, 'cpa'), /invalid CPA endpoint for provider "cpa"/)
})

test('runAlphaSearch sends the expected request and normalizes the response', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(alphaResponse()), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const config = resolveConfig({ maxResults: 1, baseURL: 'http://127.0.0.1:8317/v1' })
  const result = await runAlphaSearch({
    config,
    queries: ['query'],
    sessionId: 'abc',
    model: 'gpt-example-large',
    key: 'sk-test',
    headers: { 'User-Agent': 'UA-test', Originator: 'codex_cli_rs' },
    turn: { turn: 1, turnId: 'turn-uuid', createdAt: 1700000000, userText: 'the human prompt' },
    fetchImpl,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://127.0.0.1:8317/v1/alpha/search')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-test')
  assert.equal(calls[0].init.headers['User-Agent'], 'UA-test')
  assert.equal(calls[0].init.headers.Originator, 'codex_cli_rs')
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.id, 'abc')
  assert.equal(body.model, 'gpt-example-large')
  assert.equal(body.input[0].content[0].text, 'the human prompt')
  assert.equal(body.input[0].internal_chat_message_metadata_passthrough.turn_id, 'turn-uuid')
  assert.equal(result.sources.length, 1)
  assert.equal(result.truncated, true)
})

test('runMessagesSearch sends the expected Anthropic request and normalizes the response', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(messagesResponse()), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const config = resolveConfig({ maxResults: 5, baseURL: 'http://127.0.0.1:8317/v1' })
  const result = await runMessagesSearch({
    config,
    queries: ['query'],
    model: 'deepseek-flash',
    key: 'sk-test',
    fetchImpl,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://127.0.0.1:8317/v1/messages')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers['x-api-key'], 'sk-test')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-test')
  assert.equal(calls[0].init.headers['anthropic-version'], '2023-06-01')
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.model, 'deepseek-flash')
  assert.deepEqual(body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }])
  assert.equal(result.sources.length, 2)
})

test('runAlphaSearch surfaces HTTP and JSON failures', async () => {
  const config = resolveConfig({ baseURL: 'http://127.0.0.1:8317/v1' })
  await assert.rejects(
    runAlphaSearch({
      config,
      queries: ['q'],
      sessionId: 'abc',
      model: 'gpt-example-large',
      key: 'k',
      fetchImpl: async () => new Response('bad gateway', { status: 502 }),
    }),
    /HTTP 502/,
  )
  await assert.rejects(
    runAlphaSearch({
      config,
      queries: ['q'],
      sessionId: 'abc',
      model: 'gpt-example-large',
      key: 'k',
      fetchImpl: async () => new Response('not json', { status: 200 }),
    }),
    /invalid JSON/,
  )
})

test('runMessagesSearch surfaces HTTP and JSON failures', async () => {
  const config = resolveConfig({ baseURL: 'http://127.0.0.1:8317/v1' })
  await assert.rejects(
    runMessagesSearch({
      config,
      queries: ['q'],
      model: 'deepseek-flash',
      key: 'k',
      fetchImpl: async () => new Response('bad gateway', { status: 502 }),
    }),
    /HTTP 502/,
  )
  await assert.rejects(
    runMessagesSearch({
      config,
      queries: ['q'],
      model: 'deepseek-flash',
      key: 'k',
      fetchImpl: async () => new Response('not json', { status: 200 }),
    }),
    /invalid JSON/,
  )
})

test('a cancellation surfaces as an AbortError, never as [object Object]', async () => {
  const config = resolveConfig({ baseURL: 'http://127.0.0.1:8317/v1' })
  // DSH aborts a superseded step with a plain reason object, and fetch rejects
  // with that value unchanged. Rethrowing it verbatim rendered as
  // "Error: [object Object]" in the transcript.
  const hanging = () => async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
  })
  const controller = new AbortController()
  setTimeout(() => controller.abort({ kind: 'disposed' }), 10)
  await assert.rejects(
    runMessagesSearch({
      config,
      queries: ['q'],
      model: 'deepseek-flash',
      key: 'k',
      signal: controller.signal,
      fetchImpl: hanging(),
    }),
    error => {
      assert.equal(error instanceof Error, true)
      assert.equal(error.name, 'AbortError')
      assert.equal(typeof error.message, 'string')
      assert.notEqual(error.message, '[object Object]')
      return true
    },
  )
})

test('an Error abort reason keeps its own message', async () => {
  const config = resolveConfig({ baseURL: 'http://127.0.0.1:8317/v1' })
  const hanging = () => async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
  })
  const controller = new AbortController()
  setTimeout(() => controller.abort(new Error('agent "x" lifecycle disposed')), 10)
  await assert.rejects(
    runMessagesSearch({
      config,
      queries: ['q'],
      model: 'deepseek-flash',
      key: 'k',
      signal: controller.signal,
      fetchImpl: hanging(),
    }),
    /lifecycle disposed/,
  )
})

test('runAlphaSearch rejects an oversized response before parsing it', async () => {
  const config = resolveConfig({ baseURL: 'http://127.0.0.1:8317/v1' })
  await assert.rejects(
    runAlphaSearch({
      config,
      queries: ['q'],
      sessionId: 'abc',
      model: 'gpt-example-large',
      key: 'k',
      fetchImpl: async () => new Response('{}', {
        status: 200,
        headers: { 'content-length': String(5 * 1024 * 1024) },
      }),
    }),
    /response exceeds/,
  )
})
