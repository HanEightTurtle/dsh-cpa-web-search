import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('manifest declares the transitional dual-host DSH support range', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  // This release bridges DSH 0.2.2-rc.5 and 0.3.0-rc.3. The next release
  // drops 0.2.x support and narrows this range to ^0.3.0-rc.3.
  assert.equal(manifest.engines.dsh, '^0.2.2-rc.5 || ^0.3.0-rc.3')
  assert.equal(manifest.engines.node, '>=24.9.0')
})
