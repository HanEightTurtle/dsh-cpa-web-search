import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createSettingsStore,
  defaultStatePath,
  normalizeOverrides,
  normalizeSettings,
  readSettingsFile,
  resolveDataPath,
  seedSettings,
  writeSettingsFile,
} from '../state.js'
import { BUILTIN_HEADERS } from '../defaults.js'

test('the default state file lives under the DSH home storages directory', () => {
  const home = join(tmpdir(), 'cpa-web-search-home')
  const ctx = { get: name => name === 'dshHomePath' ? () => home : undefined }
  const expected = join(home, 'storages', 'cpa-web-search', 'state.json')
  assert.equal(defaultStatePath(ctx), expected)
  assert.equal(resolveDataPath(ctx, { dataPath: '' }), expected)
  assert.equal(resolveDataPath(ctx, { dataPath: join(home, 'custom.json') }), join(home, 'custom.json'))
  assert.throws(() => resolveDataPath(ctx, { dataPath: 'relative.json' }), /must be an absolute path/)
})

test('defaultStatePath accepts a string dshHomePath for older contexts', () => {
  const home = join(tmpdir(), 'cpa-web-search-string-home')
  assert.equal(
    defaultStatePath({ get: name => name === 'dshHomePath' ? home : undefined }),
    join(home, 'storages', 'cpa-web-search', 'state.json'),
  )
})

test('normalizeOverrides accepts only alpha/deepseek overrides', () => {
  assert.deepEqual(normalizeOverrides({
    cpa: { 'gpt-example-large': 'alpha', 'deepseek-flash': 'deepseek' },
    empty: {},
  }), {
    cpa: { 'gpt-example-large': 'alpha', 'deepseek-flash': 'deepseek' },
  })
})

test('normalizeOverrides rejects legacy names and invalid shapes', () => {
  assert.throws(() => normalizeOverrides({ cpa: { 'deepseek-flash': 'messages' } }), /must be one of alpha, deepseek/)
  assert.throws(() => normalizeOverrides({ cpa: { 'gpt-example-large': 'official' } }), /must be one of alpha, deepseek/)
  assert.throws(() => normalizeOverrides({ cpa: { 'gpt-example-large': 1 } }), /must be one of alpha, deepseek/)
  assert.throws(() => normalizeOverrides({ '': { 'gpt-example-large': 'alpha' } }), /provider id is invalid/)
  assert.throws(() => normalizeOverrides('nope'), /overrides must be an object/)
  assert.throws(() => normalizeOverrides({ cpa: 'nope' }), /overrides\.cpa must be an object/)
})

test('normalizeOverrides keeps prototype-named keys as own properties', () => {
  const result = normalizeOverrides(Object.fromEntries([
    ['__proto__', Object.fromEntries([['__proto__', 'alpha']])],
  ]))
  assert.equal(Object.getPrototypeOf(result), Object.prototype)
  assert.equal(Object.hasOwn(result, '__proto__'), true)
  const models = result['__proto__']
  assert.equal(Object.getPrototypeOf(models), Object.prototype)
  assert.equal(Object.hasOwn(models, '__proto__'), true)
  assert.equal(models['__proto__'], 'alpha')
})

test('normalizeSettings ignores unknown fields and rejects a non-object', () => {
  assert.deepEqual(normalizeSettings({
    enabled: true,
    overrides: { cpa: { 'gpt-example-large': 'alpha' } },
    headers: { 'user-agent': 'UA' },
    extra: 'ignored',
  }), {
    enabled: true,
    overrides: { cpa: { 'gpt-example-large': 'alpha' } },
    headers: { 'User-Agent': 'UA' },
  })
  assert.throws(() => normalizeSettings(null), /settings must be an object/)
  assert.throws(() => normalizeSettings([]), /settings must be an object/)
})

test('seedSettings merges built-in and configured headers', () => {
  const seeded = seedSettings({
    enabled: true,
    overrides: { cpa: { 'deepseek-flash': 'deepseek' } },
    headers: { 'User-Agent': 'UA-test', Originator: 'codex_cli_rs' },
  })
  assert.equal(seeded.enabled, true)
  assert.deepEqual(seeded.overrides, { cpa: { 'deepseek-flash': 'deepseek' } })
  assert.equal(seeded.headers['User-Agent'], 'UA-test')
  assert.equal(seeded.headers.Originator, 'codex_cli_rs')
  assert.equal('X-Codex-Beta-Features' in seeded.headers, false)
})

test('built-in headers default to the CPA Codex snapshot', () => {
  // Must match the Codex User-Agent and Originator snapshot bundled with
  // official CPA (`codexDefaultUA` / `codexDefaultOriginator`).
  assert.deepEqual({ ...BUILTIN_HEADERS }, {
    'User-Agent': 'codex-tui/0.154.0 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.154.0)',
    Originator: 'codex-tui',
  })
  const seeded = seedSettings({ enabled: true, overrides: {}, headers: {} })
  assert.deepEqual(seeded.headers, { ...BUILTIN_HEADERS })
  // An explicit empty value still means "do not send this header".
  const cleared = seedSettings({ enabled: true, overrides: {}, headers: { 'User-Agent': '' } })
  assert.equal(cleared.headers['User-Agent'], '')
  assert.equal(cleared.headers.Originator, 'codex-tui')
})

test('a stored settings document with a removed header is still readable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-legacy-'))
  const path = join(dir, 'state.json')
  await writeFile(path, JSON.stringify({
    version: 1,
    enabled: true,
    overrides: {},
    headers: { 'X-Codex-Beta-Features': 'remote_compaction_v2', Originator: 'codex_cli_rs' },
  }))
  const loaded = readSettingsFile(path)
  assert.equal(loaded.enabled, true)
  assert.deepEqual(loaded.headers, { Originator: 'codex_cli_rs' })
})

test('a stored document without headers falls back to the seed headers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-headers-'))
  const path = join(dir, 'state.json')
  await writeFile(path, JSON.stringify({ version: 1, enabled: true, overrides: {} }))
  const defaults = { headers: { 'User-Agent': 'UA-default', Originator: 'codex-tui' } }
  assert.deepEqual(readSettingsFile(path, defaults).headers, defaults.headers)
  // A partial header block fills only the omitted field; explicit values win.
  await writeFile(path, JSON.stringify({
    version: 1,
    enabled: true,
    overrides: {},
    headers: { Originator: 'custom-origin' },
  }))
  assert.deepEqual(readSettingsFile(path, defaults).headers, {
    'User-Agent': 'UA-default',
    Originator: 'custom-origin',
  })
  // Explicit empty strings stay explicit and keep suppressing the headers.
  await writeFile(path, JSON.stringify({
    version: 1,
    enabled: true,
    overrides: {},
    headers: { 'User-Agent': '', Originator: '' },
  }))
  assert.deepEqual(readSettingsFile(path, defaults).headers, { 'User-Agent': '', Originator: '' })
})

test('saving an empty header map persists the effective defaults consistently', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-saved-defaults-'))
  const path = join(dir, 'state.json')
  const store = createSettingsStore({ get: () => dir }, {
    enabled: true,
    overrides: {},
    headers: { Originator: 'custom-origin' },
    dataPath: path,
  })
  const saved = await store.save({ enabled: true, overrides: {}, headers: {} })
  // The in-memory result and a fresh read agree, and a partial save resolves
  // the omitted field instead of silently dropping it until the next restart.
  assert.equal(saved.headers['User-Agent'], BUILTIN_HEADERS['User-Agent'])
  assert.equal(saved.headers.Originator, 'custom-origin')
  assert.deepEqual(store.get().headers, saved.headers)
  assert.deepEqual(readSettingsFile(path).headers, saved.headers)
  const partial = await store.save({ enabled: true, overrides: {}, headers: { 'User-Agent': '' } })
  assert.equal(partial.headers['User-Agent'], '')
  assert.equal(partial.headers.Originator, 'custom-origin')
  assert.deepEqual(readSettingsFile(path).headers, partial.headers)
})

test('createSettingsStore seeds missing headers from the built-in defaults', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-store-headers-'))
  const path = join(dir, 'state.json')
  await writeFile(path, JSON.stringify({ version: 1, enabled: true, overrides: {} }))
  const store = createSettingsStore({ get: () => dir }, {
    enabled: false,
    overrides: {},
    headers: { Originator: 'custom-origin' },
    dataPath: path,
  })
  assert.equal(store.get().headers['User-Agent'], BUILTIN_HEADERS['User-Agent'])
  assert.equal(store.get().headers.Originator, 'custom-origin')
})

test('state file round-trips through the atomic writer and rejects another version', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-state-'))
  const path = join(dir, 'state.json')
  const saved = await writeSettingsFile(path, {
    enabled: true,
    overrides: { cpa: { 'deepseek-flash': 'deepseek' } },
    headers: { Originator: 'codex_cli_rs' },
  })
  assert.equal(saved.enabled, true)
  assert.deepEqual(readSettingsFile(path), saved)
  const doc = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(doc.version, 1)
  assert.deepEqual(doc.overrides, { cpa: { 'deepseek-flash': 'deepseek' } })
  await writeFile(path, JSON.stringify({ version: 2 }))
  assert.throws(() => readSettingsFile(path), /unsupported state version/)
})

test('a missing state file reads as undefined', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-missing-'))
  assert.equal(readSettingsFile(join(dir, 'state.json')), undefined)
})

test('createSettingsStore seeds from config and survives a corrupt file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-store-'))
  const path = join(dir, 'state.json')
  await writeFile(path, 'not json')
  const store = createSettingsStore({ get: () => dir }, {
    enabled: true,
    overrides: { cpa: { 'gpt-example-large': 'alpha' } },
    headers: {},
    dataPath: path,
  })
  assert.match(store.error, /could not read/)
  assert.equal(store.get().enabled, true)
  assert.deepEqual(store.get().overrides, { cpa: { 'gpt-example-large': 'alpha' } })

  const saved = await store.save({
    enabled: false,
    overrides: { cpa: { 'deepseek-flash': 'deepseek' } },
    headers: {},
  })
  assert.equal(saved.enabled, false)
  assert.equal(store.error, '')
  assert.deepEqual(store.get().overrides, { cpa: { 'deepseek-flash': 'deepseek' } })
})

test('concurrent saves are serialized and keep the last requested state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpa-web-search-saves-'))
  const path = join(dir, 'state.json')
  const store = createSettingsStore({ get: () => dir }, {
    enabled: false,
    overrides: {},
    headers: {},
    dataPath: path,
  })
  const first = { enabled: true, overrides: { cpa: { 'gpt-example-large': 'alpha' } }, headers: {} }
  const second = { enabled: false, overrides: { cpa: { 'deepseek-flash': 'deepseek' } }, headers: {} }
  await Promise.all([store.save(first), store.save(second)])
  const expected = {
    ...second,
    headers: { ...BUILTIN_HEADERS },
  }
  assert.deepEqual(store.get(), expected)
  assert.deepEqual(readSettingsFile(path), expected)
})
