import { readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { BACKENDS, BUILTIN_HEADERS, HEADER_NAMES, LEGACY_HEADER_NAMES } from './defaults.js'

const STATE_VERSION = 1
const MAX_PROVIDERS = 200
const MAX_MODELS = 1000
const MAX_ID = 512
const MAX_HEADER_VALUE = 8192

const HEADER_BY_LOWER = new Map(HEADER_NAMES.map(name => [name.toLowerCase(), name]))
const LEGACY_HEADER_SET = new Set(LEGACY_HEADER_NAMES.map(name => name.toLowerCase()))
const BACKEND_SET = new Set(BACKENDS)

function canonicalBackend(value) {
  return typeof value === 'string' && BACKEND_SET.has(value) ? value : undefined
}

/** An absent value is an empty object; anything else must be a plain object. */
function readObject(value, field) {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`)
  return value
}

/** Define an own enumerable key even when it is a prototype setter name. */
function setOwn(object, key, value) {
  Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true })
}

function boundedId(value, field) {
  if (typeof value !== 'string') throw new Error(`${field} must be a string`)
  const text = value.trim()
  if (text === '' || text.length > MAX_ID || /[\r\n\0]/u.test(text)) throw new Error(`${field} is invalid`)
  return text
}

function readEnabled(value) {
  if (value === undefined || value === null) return false
  if (typeof value !== 'boolean') throw new Error('enabled must be a boolean')
  return value
}

/**
 * Validate the explicit per-route override map: `{ provider: { model: backend } }`.
 * An absent pair follows the default model-prefix rule; a provider with no valid
 * models is dropped; an unknown backend is rejected.
 */
export function normalizeOverrides(raw) {
  const source = readObject(raw, 'overrides')
  const entries = Object.entries(source)
  if (entries.length > MAX_PROVIDERS) throw new Error(`at most ${MAX_PROVIDERS} providers can be selected`)
  const overrides = {}
  for (const [rawProvider, rawModels] of entries) {
    const provider = boundedId(rawProvider, 'provider id')
    const models = readObject(rawModels, `overrides.${provider}`)
    const modelEntries = Object.entries(models)
    if (modelEntries.length > MAX_MODELS) throw new Error(`at most ${MAX_MODELS} models can be selected for ${provider}`)
    const selected = {}
    for (const [rawModel, rawBackend] of modelEntries) {
      const model = boundedId(rawModel, `model id for ${provider}`)
      const backend = canonicalBackend(rawBackend)
      if (backend === undefined) {
        throw new Error(`backend for ${provider}/${model} must be one of ${BACKENDS.join(', ')}`)
      }
      setOwn(selected, model, backend)
    }
    if (Object.keys(selected).length > 0) setOwn(overrides, provider, selected)
  }
  return overrides
}

/** Validate fixed header values and return canonical header names. */
export function normalizeHeaders(raw) {
  const source = readObject(raw, 'headers')
  const headers = {}
  for (const [rawName, rawValue] of Object.entries(source)) {
    const lower = String(rawName).toLowerCase()
    const name = HEADER_BY_LOWER.get(lower)
    if (name === undefined) {
      // A header an earlier build exposed is dropped, not rejected: an old
      // state file must stay readable after the option is removed.
      if (LEGACY_HEADER_SET.has(lower)) continue
      throw new Error(`header ${rawName} is not configurable`)
    }
    if (typeof rawValue !== 'string') throw new Error(`header ${name} must be a string`)
    if (rawValue.length > MAX_HEADER_VALUE || /[\r\n\0]/u.test(rawValue)) throw new Error(`header ${name} is invalid`)
    headers[name] = rawValue
  }
  return headers
}

/** Validate one settings object; unknown fields are ignored. */
export function normalizeSettings(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('settings must be an object')
  }
  return {
    enabled: readEnabled(raw.enabled),
    overrides: normalizeOverrides(raw.overrides),
    headers: normalizeHeaders(raw.headers),
  }
}

/** The enable switch plus explicit route overrides and fixed alpha headers. */
export function seedSettings(config) {
  return {
    enabled: config.enabled === true,
    overrides: normalizeOverrides(config.overrides),
    headers: normalizeHeaders({ ...BUILTIN_HEADERS, ...config.headers }),
  }
}

/** Drop empty values: an empty input means "do not send this header". */
export function effectiveHeaders(headers) {
  const normalized = normalizeHeaders(headers)
  const out = {}
  for (const [name, value] of Object.entries(normalized)) {
    if (value !== '') out[name] = value
  }
  return out
}

/**
 * Fill omitted header fields from `defaults`; an explicit value, including an
 * empty string that suppresses a header, always wins.
 */
function mergeHeaderDefaults(headers, defaults) {
  return normalizeHeaders({ ...defaults, ...headers })
}

/** `$DSH_HOME/storages/cpa-web-search/state.json`, matching other DSH plugins. */
export function defaultStatePath(ctx) {
  let home
  try {
    const provider = ctx?.get?.('dshHomePath')
    // DSH provides `dshHomePath` as a path-joining function, not a string.
    home = typeof provider === 'function' ? provider() : provider
  } catch {
    home = undefined
  }
  if (typeof home !== 'string' || home.trim() === '') home = process.env.DSH_HOME
  if (typeof home !== 'string' || home.trim() === '') home = join(homedir(), '.dsh')
  if (home === '~') home = homedir()
  else if (home.startsWith('~/') || home.startsWith('~\\')) home = join(homedir(), home.slice(2))
  return join(home, 'storages', 'cpa-web-search', 'state.json')
}

export function resolveDataPath(ctx, config) {
  if (typeof config.dataPath === 'string' && config.dataPath.trim() !== '') {
    if (!isAbsolute(config.dataPath)) throw new Error('dataPath must be an absolute path')
    return config.dataPath
  }
  return defaultStatePath(ctx)
}

/**
 * Read and validate one state document. A missing file returns undefined.
 * When `options.headers` (the configured seed) is supplied, omitted header
 * fields fall back to it per field, while an explicit value, including an
 * empty string that suppresses a header, still wins.
 */
export function readSettingsFile(path, options = {}) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return undefined
    throw error
  }
  const doc = JSON.parse(text)
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('state must be a JSON object')
  if (doc.version !== STATE_VERSION) throw new Error(`unsupported state version ${String(doc.version)}`)
  const settings = normalizeSettings(doc)
  if (options?.headers !== undefined && options.headers !== null) {
    settings.headers = mergeHeaderDefaults(settings.headers, normalizeHeaders(options.headers))
  }
  return settings
}

/** Atomically replace the state document; the caller owns serialization. */
export async function writeSettingsFile(path, settings) {
  const normalized = normalizeSettings(settings)
  const doc = {
    version: STATE_VERSION,
    enabled: normalized.enabled,
    overrides: normalized.overrides,
    headers: normalized.headers,
    updatedAt: new Date().toISOString(),
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o600 })
    try {
      await rename(temp, path)
    } catch (error) {
      const code = error !== null && typeof error === 'object' ? error.code : undefined
      if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EBUSY') throw error
      await writeFile(path, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o600 })
      try {
        await unlink(temp)
      } catch {
        /* the temporary file is best-effort */
      }
    }
  } catch (error) {
    try {
      await unlink(temp)
    } catch {
      /* the temporary file is best-effort */
    }
    throw error
  }
  return normalized
}

/**
 * In-memory settings store backed by the standard DSH storage path. A missing
 * file seeds from the plugin configuration; a corrupt file keeps the seed and
 * reports the error to the settings page.
 */
export function createSettingsStore(ctx, config) {
  const path = resolveDataPath(ctx, config)
  const defaults = { headers: normalizeHeaders({ ...BUILTIN_HEADERS, ...config.headers }) }
  const seed = seedSettings(config)
  const listeners = new Set()
  let settings = seed
  let error = ''
  let queue = Promise.resolve()
  try {
    const loaded = readSettingsFile(path, defaults)
    if (loaded !== undefined) settings = loaded
  } catch (cause) {
    error = `could not read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`
  }
  const snapshot = () => ({
    enabled: settings.enabled === true,
    overrides: normalizeOverrides(settings.overrides),
    headers: normalizeHeaders(settings.headers),
  })
  return {
    path,
    defaults,
    get error() {
      return error
    },
    get() {
      return snapshot()
    },
    /** Observe committed settings changes. The returned function unsubscribes. */
    subscribe(listener) {
      if (typeof listener !== 'function') throw new Error('settings listener must be a function')
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Serialize writes so two pages cannot overwrite each other out of order. */
    async save(next) {
      const operation = queue.then(async () => {
        const normalized = normalizeSettings(next)
        const saved = await writeSettingsFile(path, {
          ...normalized,
          headers: mergeHeaderDefaults(normalized.headers, defaults.headers),
        })
        settings = saved
        error = ''
        const value = snapshot()
        for (const listener of [...listeners]) {
          try {
            listener(value)
          } catch {
            /* a failing observer must not undo a committed save */
          }
        }
        return value
      })
      queue = operation.then(() => undefined, () => undefined)
      return operation
    },
  }
}
