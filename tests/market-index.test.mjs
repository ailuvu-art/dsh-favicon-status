import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { marketInstallTarget, parseMarketIndex } from '@deepseek-ai/dsh-plugin-market-index'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'scripts/market-index.mjs')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const document = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8'))
const index = parseMarketIndex(document, 'https://raw.githubusercontent.com/ailuvu-art/dsh-favicon-status/main/index.json')

/** Run the generator with arguments and capture its result. */
function market(...args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })
}

test('committed index lists a valid version for this package', () => {
  const plugin = index.plugins.find(candidate => candidate.name === pkg.name)
  assert.ok(plugin, `index lists ${pkg.name}`)
  assert.ok(plugin.versions.length > 0, 'index lists at least one version')
  const current = plugin.versions.find(candidate => candidate.version === pkg.version)
  if (current) assert.equal(current.engines.dsh, pkg.engines.dsh)
  const tags = document.plugins[0]?.['dist-tags'] ?? {}
  assert.ok(Object.values(tags).includes(plugin.versions[0].version))
})

test('the listed source has a derivable, pinned install spec', () => {
  const plugin = index.plugins.find(candidate => candidate.name === pkg.name)
  const version = plugin.versions[0]
  const target = marketInstallTarget(plugin.name, version)
  if (version.source.type === 'git') {
    assert.match(version.source.commit, /^[0-9a-f]{40}$/)
    assert.equal(target.spec, `git+${version.source.url}.git#${version.source.commit}`)
    const seconds = Number(execFileSync('git', ['show', '-s', '--format=%ct', version.source.commit], {
      cwd: root,
      encoding: 'utf8',
    }).trim())
    assert.equal(version.publishTimestamp, seconds)
  } else {
    assert.equal(version.source.type, 'npm')
    assert.equal(target.spec, `${plugin.name}@${version.version}`)
    if (version.source.registry) assert.equal(target.registry, version.source.registry)
    assert.ok(Number.isSafeInteger(version.publishTimestamp) && version.publishTimestamp > 0)
  }
})

test('validate accepts the committed index, and --release accepts a current version', t => {
  const result = market('--validate')
  assert.equal(result.status, 0, result.stderr || result.stdout)
  const plugin = index.plugins.find(candidate => candidate.name === pkg.name)
  if (!plugin.versions.some(candidate => candidate.version === pkg.version)) {
    t.skip('version bump is not indexed yet; the Release workflow validates it after publishing')
    return
  }
  const release = market('--validate', '--release')
  assert.equal(release.status, 0, release.stderr || release.stdout)
})

test('rejects an abbreviated commit instead of pinning it', () => {
  const result = market('--commit', 'deadbeef')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /40-character/)
})

test('--release requires --validate', () => {
  const result = market('--release')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /requires --validate/)
})

test('package.json and package-lock.json declare top-level engines.dsh >=0.2.3-alpha.1', () => {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
  assert.equal(pkg.engines?.dsh, '>=0.2.3-alpha.1')
  assert.equal(pkg.dsh?.engines, undefined)
  assert.equal(lock.version, pkg.version)
  assert.equal(lock.packages?.['']?.version, pkg.version)
  assert.deepEqual(lock.packages?.['']?.engines, pkg.engines)
})

test('buildIndex rejects a commit that only declares legacy dsh.engines.dsh', () => {
  const result = market('--commit', 'd664c84d0a209b7773d19f03886bb13b60556635')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /package\.json must declare engines\.dsh/)
})

test('npm pack ships exact bundle files and valid locale detail assets', () => {
  const packed = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' }))
  const paths = new Set(packed[0].files.map(entry => entry.path))
  for (const required of ['package.json', 'cordis.patch.yml', 'index.js', 'client.js', 'icon.svg', 'docs/DETAIL.md', 'docs/preview.svg', 'locale/en.json', 'locale/vi.json', 'README.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.ok(paths.has(required), `tarball includes ${required}`)
  }
  for (const file of paths) {
    assert.doesNotMatch(file, /^(docs\/superpowers|docs\/mockups|tests|scripts|index\.json)/, `tarball excludes ${file}`)
  }
  for (const localeFile of ['locale/en.json', 'locale/vi.json']) {
    const locale = JSON.parse(readFileSync(join(root, localeFile), 'utf8'))
    assert.equal(locale.meta?.detail, 'docs/DETAIL.md')
  }
})

test('DETAIL.md and README.md document 0.5.0 domain mark and >=0.2.3-alpha.1 floor without Plugin Manager pitfalls', () => {
  const detail = readFileSync(join(root, 'docs/DETAIL.md'), 'utf8')
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const prose = detail.replace(/```[\s\S]*?```|`[^`\n]*`/g, '')
  assert.ok(Buffer.byteLength(detail, 'utf8') < 1024 * 1024)
  assert.doesNotMatch(prose, /<[a-z][^>\n]*>/i, 'no raw HTML in DETAIL.md')
  assert.doesNotMatch(detail, /\]\((?!https?:\/\/|preview\.svg)[^)]+\)/, 'no relative links other than preview.svg')
  assert.doesNotMatch(detail, /0\.2\.2-rc\.3/)
  assert.doesNotMatch(readme, /0\.2\.2-rc\.3/)
  assert.match(detail, /0\.2\.3-alpha\.1/)
  assert.match(readme, /0\.2\.3-alpha\.1/)
  for (const term of ['Domain mark', 'This domain', 'Hue', 'Letter', 'Upload image', 'Clear this domain', 'dsh-favicon-status.domain.v1']) {
    assert.ok(detail.includes(term), `DETAIL.md mentions ${term}`)
  }
})
