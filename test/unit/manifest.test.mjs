import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'

const ROOT = realpathSync(resolve('.'))
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const ICON_MEDIA = new Map([
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
])
const MAX_ICON_BYTES = 256 * 1024

test('包清单声明已安装插件图标，且满足 DSH 读取规则', () => {
  // DSH 只对包根 specifier 读取 package.json.icon，清单本身必须可经 exports 解析。
  assert.equal(manifest.exports['./package.json'], './package.json')
  assert.equal(manifest.icon, 'docs/pic/icon.png')
  assert.equal(isAbsolute(manifest.icon), false, 'icon 必须是包内相对路径')
  assert.ok(manifest.files.includes(manifest.icon), 'icon 必须随包发布，否则安装后读不到')
  const target = realpathSync(resolve(ROOT, manifest.icon))
  const local = relative(ROOT, target)
  assert.notEqual(local.slice(0, 3), '..' + sep, 'icon 必须留在包目录内')
  assert.ok(existsSync(target), 'icon 文件必须存在')
  assert.ok(ICON_MEDIA.has(extname(target).toLowerCase()), 'icon 只接受 SVG / PNG / JPEG / WebP')
  assert.ok(statSync(target).size <= MAX_ICON_BYTES, 'icon 不得超过 256 KiB')
})

test('图标与 README 头图是同一份资源', () => {
  assert.ok(readFileSync('README.md', 'utf8').includes(manifest.icon))
  assert.ok(readFileSync('README.en.md', 'utf8').includes(manifest.icon))
})
