import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectExpectedFiles, findPackProblems, firstPackMetadata, npmInvocation } from '../../scripts/check-pack.mjs'

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const pkgName = manifest.name
const pkgVersion = manifest.version

function packOf(paths) {
  return {
    name: pkgName,
    version: pkgVersion,
    filename: `${pkgName}-${pkgVersion}.tgz`,
    files: paths.map((path) => ({ path })),
    size: 1,
  }
}

test('真实 tarball 与 package.json#files 契约一致', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'dsh-token-dash-pack-test-'))
  try {
    const npm = npmInvocation()
    const stdout = execFileSync(
      npm.command,
      [...npm.args, 'pack', '--json', '--ignore-scripts', '--pack-destination', scratch],
      { encoding: 'utf8', shell: npm.shell === true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const pack = firstPackMetadata(JSON.parse(stdout))
    const expected = collectExpectedFiles(process.cwd(), manifest)
    assert.deepEqual(findPackProblems(pack, expected), [])
    const paths = pack.files.map((file) => file.path)
    assert.ok(paths.includes('package.json'))
    assert.ok(paths.includes('index.js'))
    assert.ok(paths.includes('client.js'))
    assert.ok(paths.includes('docs/pic/icon.png'))
    assert.ok(!paths.some((path) => path.startsWith('test/') || path.startsWith('scripts/') || path.startsWith('.tmp/')))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

test('findPackProblems 接受 npm pack 数组与 package-keyed JSON 输出', () => {
  const expected = new Set(['package.json', 'index.js'])
  const pack = packOf(['package.json', 'index.js'])
  assert.deepEqual(findPackProblems(firstPackMetadata(pack), expected), [])
  assert.deepEqual(findPackProblems(firstPackMetadata([pack]), expected), [])
  assert.deepEqual(findPackProblems(firstPackMetadata({ [pkgName]: pack }), expected), [])
  assert.throws(() => firstPackMetadata([]), /未返回有效的 tarball metadata/)
})

test('collectExpectedFiles 展开 files 中的目录并带上 package.json', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-token-dash-files-'))
  try {
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'a.js'), 'export {}\n')
    writeFileSync(join(root, 'index.js'), 'export {}\n')
    const expected = collectExpectedFiles(root, { files: ['index.js', 'src'] })
    assert.deepEqual([...expected].sort(), ['index.js', 'package.json', 'src/a.js'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('collectExpectedFiles 遇到不存在的清单路径会失败', () => {
  assert.throws(() => collectExpectedFiles(process.cwd(), { files: ['missing-file.js'] }), /package\.json#files/)
})

test('findPackProblems 发现漏发、多发与禁止文件', () => {
  const expected = new Set(['package.json', 'index.js'])
  assert.deepEqual(
    findPackProblems(packOf(['package.json', 'index.js']), expected),
    [],
  )
  const missing = findPackProblems(packOf(['package.json']), expected)
  assert.ok(missing.some((problem) => problem.includes('缺少应发布文件: index.js')))
  const extra = findPackProblems(packOf(['package.json', 'index.js', 'secret.txt']), expected)
  assert.ok(extra.some((problem) => problem.includes('未在 package.json#files 声明')))
  const forbiddenDir = findPackProblems(packOf(['package.json', 'index.js', '.tmp/leak.txt']), expected)
  assert.ok(forbiddenDir.some((problem) => problem.includes('不应进入 tarball')))
  const forbiddenFile = findPackProblems(packOf(['package.json', 'index.js', 'extra.log']), expected)
  assert.ok(forbiddenFile.some((problem) => problem.includes('禁止文件')))
  const empty = findPackProblems({ ...packOf([]), files: [] }, expected)
  assert.ok(empty.some((problem) => problem.includes('tarball 为空')))
  const wrongName = findPackProblems({ ...packOf(['package.json', 'index.js']), filename: 'other.tgz' }, expected)
  assert.ok(wrongName.some((problem) => problem.includes('文件名')))
})

test('findPackProblems 接受根目录自动附带的 README 与 LICENSE', () => {
  const expected = new Set(['package.json', 'index.js'])
  const problems = findPackProblems(packOf(['package.json', 'index.js', 'README.md', 'LICENSE']), expected)
  assert.deepEqual(problems, [])
})
