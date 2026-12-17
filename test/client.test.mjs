import test from 'node:test'
import assert from 'node:assert/strict'

test('client module registers the localized bundle configuration page', async () => {
  let module = null
  const react = {
    createElement: () => null,
    useEffect: () => {},
    useState: value => [value, () => {}],
  }
  globalThis.window = {
    __ModuleLoader__: {
      load(entry) {
        assert.equal(entry.id, 'dsh-cpa-web-search')
        module = entry.factory(name => {
          assert.equal(name, 'react')
          return react
        })
      },
    },
  }
  const loaded = await import('../client.js?test=' + Date.now())
  assert.ok(loaded !== undefined)
  assert.equal(module.name, 'cpa-web-search-settings')
  assert.deepEqual(module.inject, ['slots', 'connection', 'locale'])
  let registered = null
  const registrations = []
  const ctx = {
    connection: {
      rpc: {
        call: async () => ({ ok: true, value: {} }),
      },
    },
    locale: {
      register(ns, dictionaries) {
        registrations.push({ ns, dictionaries })
        return () => {}
      },
      bind() {
        return key => key
      },
    },
    effect(callback) {
      return callback()
    },
    slots: {
      inject(name, callback) {
        assert.equal(name, 'plugins.bundle.config')
        callback()
      },
      register(options, component) {
        registered = { options, component }
        return () => {}
      },
    },
  }
  module.apply(ctx)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].ns, 'cpaWebSearch')
  assert.ok(registrations[0].dictionaries.en.title)
  assert.ok(registrations[0].dictionaries.zh.title)
  assert.ok(registrations[0].dictionaries.en.endpointInvalidBaseURL)
  assert.ok(registrations[0].dictionaries.zh.endpointInvalidBaseURL)
  // The companion hint is part of the page, not only the README.
  assert.match(registrations[0].dictionaries.en.companionMissing, /dsh-plugin-plain-session-id/)
  assert.match(registrations[0].dictionaries.zh.companionMissing, /dsh-plugin-plain-session-id/)
  assert.match(registrations[0].dictionaries.en.companionTitle, /Recommended/)
  assert.match(registrations[0].dictionaries.zh.companionTitle, /推荐/)
  assert.equal('companionRequired' in registrations[0].dictionaries.en, false)
  assert.equal('companionRequired' in registrations[0].dictionaries.zh, false)
  assert.equal(registered.options.key, 'dsh-cpa-web-search')
  assert.equal(registered.options.locale, 'cpaWebSearch')
  assert.equal(typeof registered.component, 'function')
  delete globalThis.window
})
