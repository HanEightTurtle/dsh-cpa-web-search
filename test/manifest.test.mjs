import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('manifest declares the DSH 0.3 support range', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.3')
  assert.equal(manifest.engines.node, '^24.22.3 || >=26.13.1')
  assert.equal(manifest.peerDependencies.react, '^19.3.1')
  assert.deepEqual(manifest.dsh.client.inject, [
    '@deepseek-ai/dsh-client-connection',
    '@deepseek-ai/dsh-client-locale',
  ])
})
