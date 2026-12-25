#!/usr/bin/env node
/**
 * 打包卫生检查：在系统临时目录实际执行 npm pack，确认 tarball 只包含发布所需文件。
 * 用法：node scripts/check-pack.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FORBIDDEN_TOP_DIRS = new Set(['.git', '.github', '.tmp', 'build', 'node_modules', 'test', 'scripts', 'tools', 'reference', 'npm-reports', 'listing'])
const FORBIDDEN_FILE = /(^|\/)(\.env($|\.)|\.DS_Store$|Thumbs\.db$)|(\.log|\.tgz|\.pem|\.key|\.jsonl)$/i
// npm 会自动带上根目录的 README* 与 LICENSE*，即使 package.json#files 没列。
const AUTO_ROOT_FILES = /^(README|LICENSE|LICENCE)/i

/** 从 package.json#files 推导应进入 tarball 的完整文件集合（含目录展开与必带的 package.json）。 */
export function collectExpectedFiles(root, manifest) {
  const expected = new Set(['package.json'])
  for (const entry of manifest.files ?? []) {
    const absolute = join(root, entry)
    let stat
    try {
      stat = statSync(absolute)
    } catch {
      throw new Error(`package.json#files 指向不存在的路径: ${entry}`)
    }
    if (stat.isDirectory()) {
      for (const file of walkFiles(root, absolute)) expected.add(file)
    } else if (stat.isFile()) {
      expected.add(entry.replace(/\\/g, '/'))
    }
  }
  return expected
}

function walkFiles(root, directory) {
  const out = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const absolute = join(directory, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(root, absolute))
    } else if (entry.isFile()) {
      out.push(relative(root, absolute).replace(/\\/g, '/'))
    }
  }
  return out
}

/** 返回 tarball 的问题清单；空数组表示通过。 */
export function findPackProblems(pack, expectedFiles) {
  const problems = []
  const expectedName = `${pack.name}-${pack.version}.tgz`
  if (pack.filename !== expectedName) {
    problems.push(`tarball 文件名 ${pack.filename} 与预期 ${expectedName} 不一致`)
  }
  const paths = new Set((pack.files ?? []).map((file) => file.path))
  if (paths.size === 0) problems.push('tarball 为空')
  for (const required of expectedFiles) {
    if (!paths.has(required)) problems.push(`缺少应发布文件: ${required}`)
  }
  for (const path of paths) {
    const top = path.split('/')[0]
    if (FORBIDDEN_TOP_DIRS.has(top)) {
      problems.push(`不应进入 tarball 的路径: ${path}`)
      continue
    }
    if (FORBIDDEN_FILE.test(path)) {
      problems.push(`tarball 含禁止文件: ${path}`)
      continue
    }
    if (!expectedFiles.has(path) && !(top === path && AUTO_ROOT_FILES.test(path))) {
      problems.push(`未在 package.json#files 声明的文件进入了 tarball: ${path}`)
    }
  }
  return problems
}

/** npm pack --json returns an array in older npm and a single object in npm 12. */
export function firstPackMetadata(result) {
  const pack = Array.isArray(result)
    ? result[0]
    : result?.files === undefined && result !== null && typeof result === 'object'
      ? Object.values(result)[0]
      : result
  if (pack === undefined || pack === null || typeof pack !== 'object') {
    throw new Error('npm pack --json 未返回有效的 tarball metadata')
  }
  return pack
}

/** 找到当前 Node 自带的 npm CLI；找不到时退回 PATH 上的 npm。 */
export function npmInvocation() {
  const fromEnv = process.env.npm_execpath
  if (fromEnv !== undefined && fromEnv.endsWith('npm-cli.js') && existsSync(fromEnv)) {
    return { command: process.execPath, args: [fromEnv] }
  }
  const candidates = [
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return { command: process.execPath, args: [candidate] }
  }
  return {
    command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
    args: [],
    shell: process.platform === 'win32',
  }
}

function main() {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const expected = collectExpectedFiles(ROOT, manifest)
  const scratch = mkdtempSync(join(tmpdir(), 'dsh-token-dash-pack-'))
  try {
    const npm = npmInvocation()
    const stdout = execFileSync(
      npm.command,
      [...npm.args, 'pack', '--json', '--ignore-scripts', '--pack-destination', scratch],
      { cwd: ROOT, encoding: 'utf8', shell: npm.shell === true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const pack = firstPackMetadata(JSON.parse(stdout))
    const problems = findPackProblems(pack, expected)
    if (problems.length > 0) {
      console.error(`[check-pack] tarball ${pack.filename} 未通过：`)
      for (const problem of problems) console.error(`  - ${problem}`)
      process.exitCode = 1
      return
    }
    console.log(`[check-pack] ${pack.filename} 通过：${pack.files.length} 个文件，${pack.size} 字节`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) main()
