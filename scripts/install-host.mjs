#!/usr/bin/env node
/**
 * Install an isolated DSH npm host fixture for integration tests.
 * Usage: node scripts/install-host.mjs <spec> <dir>
 *   spec: exact version (0.3.0-rc.4) or dist-tag (latest); dir: absolute empty/nonexistent path
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { npmInvocation } from './check-pack.mjs'

const PACKAGE = '@deepseek-ai/dsh'

/** Resolve a dist-tag or exact version to an exact version via npm view. */
export function resolveExactVersion(spec, cwd) {
  const npm = npmInvocation()
  const stdout = execFileSync(
    npm.command,
    [...npm.args, 'view', `${PACKAGE}@${spec}`, 'version', '--json'],
    { cwd, encoding: 'utf8', shell: npm.shell === true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const parsed = JSON.parse(stdout)
  const version = Array.isArray(parsed) ? parsed[parsed.length - 1] : parsed
  if (typeof version !== 'string' || version === '') throw new Error(`cannot resolve ${PACKAGE}@${spec} to a version`)
  return version
}

/** Write the fixture manifest for a resolved version. */
export function writeHostManifest(dir, version) {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    private: true,
    description: 'Isolated DSH host fixture for CI integration tests',
    dependencies: { [PACKAGE]: version },
  }, null, 2) + '\n')
}

function main() {
  const [spec = '0.3.0-rc.4', rawDir] = process.argv.slice(2)
  if (rawDir === undefined || !isAbsolute(rawDir)) throw new Error('usage: node scripts/install-host.mjs <spec> <absolute-dir>')
  const dir = resolve(rawDir)
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`refusing to overwrite non-empty directory: ${dir}`)
  mkdirSync(dir, { recursive: true })
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const version = resolveExactVersion(spec, repoRoot)
  writeHostManifest(dir, version)
  const npm = npmInvocation()
  execFileSync(npm.command, [...npm.args, 'install', '--prefix', dir, '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: dir, encoding: 'utf8', shell: npm.shell === true, stdio: 'inherit',
  })
  const installed = JSON.parse(readFileSync(join(dir, 'node_modules', PACKAGE, 'package.json'), 'utf8')).version
  if (installed !== version) throw new Error(`installed ${PACKAGE} ${installed} != resolved ${version}`)
  const cli = join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (!existsSync(cli)) throw new Error(`installed ${PACKAGE} has no lib/bin.js: ${cli}`)
  console.log(`[install-host] ${PACKAGE}@${installed} -> ${cli}`)
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) main()
