import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeHostManifest } from '../../scripts/install-host.mjs'

test('writeHostManifest 写入精确版本依赖', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-host-manifest-'))
  try {
    writeHostManifest(dir, '0.3.0-rc.4')
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    assert.equal(manifest.private, true)
    assert.equal(manifest.dependencies['@deepseek-ai/dsh'], '0.3.0-rc.4')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
