#!/usr/bin/env node
/**
 * Build or validate the plugin-market index that makes this package installable
 * from DeepSeek Harness **Plugins → Discover**.
 *
 * The index follows plugin market index format 1:
 * https://github.com/deepseek-ai/deepseek-harness/blob/main/.agents/notes/implemented/feature/2026-10-02-plugin-market-index-format.md
 *
 * Usage:
 *   node scripts/market-index.mjs                  # pin index.json to HEAD (Git source)
 *   node scripts/market-index.mjs --commit <sha>   # pin to an explicit commit
 *   node scripts/market-index.mjs --npm            # pin to the version on npm
 *   node scripts/market-index.mjs --validate       # validate the committed index.json
 *   node scripts/market-index.mjs --validate --release  # also require this package version
 *
 * The default Git source needs no npm publish: a user adds this repository as an
 * index source and Discover installs the pinned commit. `--npm` switches the
 * source to the registry after `npm publish`.
 */

import { execFileSync } from 'node:child_process'
import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_INLINE_ICON_BYTES, parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const indexPath = join(root, 'index.json')

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log(`Usage: node scripts/market-index.mjs [--commit <sha>] [--npm] [--registry <url>] [--validate [--release]]`)
  process.exit(0)
}

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

if (args.validate) {
  await validateCommitted()
} else {
  const index = await buildIndex()
  const text = `${JSON.stringify(index, null, 2)}\n`
  await writeFile(indexPath, text)
  console.log(`Wrote ${indexPath}`)
  printSummary(index)
}

/** Parse the small option set this script accepts. */
function parseArgs(argv) {
  const parsed = { npm: false, validate: false, release: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--npm') parsed.npm = true
    else if (arg === '--validate') parsed.validate = true
    else if (arg === '--release') parsed.release = true
    else if (arg === '--help' || arg === '-h') parsed.help = true
    else if (arg === '--commit' || arg === '--registry') {
      const value = argv[++i]
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} requires a value`)
      if (arg === '--commit') parsed.commit = value
      else parsed.registry = value
    }
    else throw new Error(`Unknown argument: ${arg}`)
  }
  if (parsed.commit !== undefined && !/^[0-9a-f]{40}$/.test(parsed.commit)) {
    throw new Error('--commit must be a full 40-character lower-case Git commit id')
  }
  if (parsed.release && !parsed.validate) throw new Error('--release requires --validate')
  if (parsed.registry && !parsed.npm) throw new Error('--registry requires --npm')
  if (parsed.npm && parsed.commit) throw new Error('--npm and --commit are mutually exclusive')
  return parsed
}

/** Assemble the format-1 document from the package manifest and its display resources. */
async function buildIndex() {
  const source = args.npm ? await npmSource(pkg.version) : gitSource()
  const commit = args.npm ? undefined : source.commit
  const manifest = commit ? JSON.parse(gitShow(commit, 'package.json')) : pkg
  await assertBundleManifest(manifest, commit)
  const repositoryUrl = webRepositoryUrl(manifest)
  const title = await localizedMeta('title', commit)
  const description = await localizedMeta('description', commit)
  const version = manifest.version
  const engines = manifest.engines?.dsh
  if (typeof engines !== 'string' || engines.trim() === '') {
    throw new Error('package.json must declare engines.dsh for marketplace compatibility')
  }

  const plugin = {
    name: manifest.name,
    title,
    description,
    icon: await inlineIcon(commit, manifest),
    author: authorName(manifest, repositoryUrl),
    homepage: manifest.homepage ?? repositoryUrl,
    repository: { url: repositoryUrl, ...(manifest.repository?.directory ? { directory: manifest.repository.directory } : {}) },
    metadata: { keywords: Array.isArray(manifest.keywords) ? manifest.keywords : [] },
    'dist-tags': source.distTags ?? (version.includes('-') ? { next: version } : { latest: version }),
    versions: [{
      version,
      publishTimestamp: source.publishTimestamp,
      source: args.npm ? source.source : { type: 'git', url: repositoryUrl, commit },
      engines: { dsh: engines },
    }],
  }

  const index = {
    format: 1,
    title: { en: 'Favicon status', vi: 'Trạng thái favicon' },
    description: {
      en: 'Session status on the browser tab for DeepSeek Harness.',
      vi: 'Trạng thái Session trên tab trình duyệt cho DeepSeek Harness.',
    },
    plugins: [plugin],
  }

  const validated = parseMarketIndex(index, indexUrl(manifest))
  const listed = validated.plugins.find(candidate => candidate.name === manifest.name)
  if (!listed) throw new Error(`index does not list ${manifest.name}`)
  const install = marketInstallTarget(listed.name, listed.versions[0])
  if (!install.spec) throw new Error('market install target is empty')
  return index
}

/** Validate the committed index.json without rewriting it. */
async function validateCommitted() {
  const document = JSON.parse(await readFile(indexPath, 'utf8'))
  const index = parseMarketIndex(document, indexUrl(pkg))
  const plugin = index.plugins.find(candidate => candidate.name === pkg.name)
  if (!plugin) throw new Error(`index.json does not list ${pkg.name}`)
  const current = plugin.versions.find(candidate => candidate.version === pkg.version)
  if (args.release && !current) {
    throw new Error(`index.json does not list the package version ${pkg.version}`)
  }
  const version = current ?? plugin.versions[0]
  if (current && version.engines.dsh !== pkg.engines?.dsh) {
    throw new Error(`index.json engines.dsh (${version.engines.dsh}) does not match package.json (${pkg.engines?.dsh})`)
  }
  const target = marketInstallTarget(plugin.name, version)
  if (version.source.type === 'git') await assertPinnedMetadata(plugin.name, version)
  else await assertBundleManifest(pkg)
  printSummary(index)
  console.log(`OK: ${pkg.name}@${version.version} -> ${target.spec}${target.registry ? ` (registry ${target.registry})` : ''}`)
}

/** Check that a Git-listed version really is the package it claims at its pinned commit. */
async function assertPinnedMetadata(name, version) {
  const manifest = JSON.parse(gitShow(version.source.commit, 'package.json'))
  await assertBundleManifest(manifest, version.source.commit)
  if (manifest.name !== name) {
    throw new Error(`${version.source.commit} contains ${manifest.name}, not ${name}`)
  }
  if (manifest.version !== version.version) {
    throw new Error(`${version.source.commit} contains ${manifest.version}, not ${version.version}`)
  }
  const pinnedEngines = manifest.engines?.dsh ?? manifest.dsh?.engines?.dsh
  if (pinnedEngines !== version.engines.dsh) {
    throw new Error(`${version.source.commit} declares engines.dsh ${pinnedEngines}, not ${version.engines.dsh}`)
  }
}

/** A bundle is a package with a patch file that exists and ships in `files`. */
async function assertBundleManifest(manifest, commit) {
  const patch = manifest.dsh?.bundle?.patch
  if (typeof patch !== 'string' || patch.trim() === '') {
    throw new Error('package.json must declare dsh.bundle.patch')
  }
  const patchInTree = patch.replace(/^\.\//, '')
  if (commit) {
    try {
      execFileSync('git', ['cat-file', '-e', `${commit}:${patchInTree}`], { cwd: root, stdio: 'ignore' })
    } catch {
      throw new Error(`bundle patch ${patch} does not exist at ${commit}`)
    }
  } else {
    try {
      const stats = await stat(join(root, patch))
      if (!stats.isFile()) throw new Error('not a file')
    } catch {
      throw new Error(`bundle patch ${patch} does not exist`)
    }
  }
  const files = Array.isArray(manifest.files) ? manifest.files : []
  if (!files.includes(patchInTree)) {
    throw new Error(`package.json "files" must include the bundle patch (${patch})`)
  }
}

/** The repository's web URL: HTTPS, no credentials, query, fragment, or .git suffix. */
function webRepositoryUrl(manifest) {
  const raw = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url
  if (typeof raw !== 'string' || raw.trim() === '') throw new Error('package.json must declare repository.url')
  let url = raw.trim().replace(/^git\+/, '')
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/.exec(url)
  if (ssh) url = `https://${ssh[1]}/${ssh[2]}`
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:') throw new Error('repository.url must resolve to an https URL')
  if (parsed.username || parsed.password) throw new Error('repository.url must not contain credentials')
  parsed.search = ''
  parsed.hash = ''
  parsed.pathname = parsed.pathname.replace(/\.git$/, '').replace(/\/$/, '')
  if (parsed.pathname.split('/').filter(Boolean).length < 2) {
    throw new Error('repository.url must name a repository, not only a host')
  }
  return parsed.href.replace(/\/$/, '')
}

/** Localized `meta.title` or `meta.description` from locale/*.json. */
async function localizedMeta(field, commit) {
  const text = {}
  let entries = []
  if (commit) {
    entries = execFileSync('git', ['ls-tree', '-r', '--name-only', commit, 'locale'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(path => path.slice('locale/'.length))
  } else {
    try {
      entries = await readdir(join(root, 'locale'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  for (const file of entries.filter(name => name.endsWith('.json')).sort()) {
    const language = file.slice(0, -'.json'.length)
    const raw = commit ? gitShow(commit, `locale/${file}`) : await readFile(join(root, 'locale', file), 'utf8')
    const locale = JSON.parse(raw)
    const value = locale?.meta?.[field]
    if (typeof value === 'string' && value.trim() !== '') text[language] = value
    else if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string' && entry.trim() !== '') text[key] = entry
      }
    }
  }
  if (!text.en) throw new Error(`locale/en.json must declare meta.${field}`)
  return text
}

/** Inline icon as a data URL so Discover needs no extra image request. */
async function inlineIcon(commit, manifest) {
  const icon = (typeof manifest.icon === 'string' ? manifest.icon : 'icon.svg').replace(/^\.\//, '')
  const bytes = commit ? execFileSync('git', ['show', `${commit}:${icon}`], { cwd: root }) : await readFile(join(root, icon))
  if (bytes.byteLength > MAX_INLINE_ICON_BYTES) throw new Error(`${icon} exceeds the ${MAX_INLINE_ICON_BYTES / 1024} KiB inline icon limit`)
  const mime = icon.endsWith('.svg') ? 'image/svg+xml'
    : icon.endsWith('.png') ? 'image/png'
      : icon.endsWith('.jpg') || icon.endsWith('.jpeg') ? 'image/jpeg'
        : icon.endsWith('.webp') ? 'image/webp'
          : undefined
  if (!mime) throw new Error('icon must be SVG, PNG, JPEG, or WebP')
  return `data:${mime};base64,${bytes.toString('base64')}`
}

/** Display author, from the npm author declaration or the repository owner. */
function authorName(manifest, repositoryUrl) {
  const author = manifest.author
  if (typeof author === 'string' && author.trim() !== '') return author.replace(/\s*<[^>]*>.*$/, '').trim()
  if (author && typeof author === 'object' && typeof author.name === 'string' && author.name.trim() !== '') return author.name
  return new URL(repositoryUrl).pathname.split('/').filter(Boolean)[0]
}

/** Git source pinned to a commit, with that commit's committer time. */
function gitSource() {
  const commit = args.commit ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  execFileSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: root, stdio: 'ignore' })
  const seconds = Number(execFileSync('git', ['show', '-s', '--format=%ct', commit], { cwd: root, encoding: 'utf8' }).trim())
  if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error(`cannot read the commit time of ${commit}`)
  return { commit, publishTimestamp: seconds }
}

/** npm source for the exact version this package publishes. */
async function npmSource(version) {
  const registry = (args.registry ?? 'https://registry.npmjs.org').replace(/\/$/, '')
  const name = pkg.name.startsWith('@') ? pkg.name.replace('/', '%2f') : pkg.name
  const response = await fetch(`${registry}/${name}`, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`npm registry answered ${response.status} for ${pkg.name}`)
  const packument = await response.json()
  const manifest = packument.versions?.[version]
  if (!manifest) throw new Error(`${pkg.name}@${version} is not published; run npm publish first`)
  const patch = manifest.dsh?.bundle?.patch
  if (typeof patch !== 'string' || patch.trim() === '') {
    throw new Error(`${pkg.name}@${version} does not declare dsh.bundle.patch`)
  }
  const files = Array.isArray(manifest.files) ? manifest.files : []
  if (!files.includes(patch.replace(/^\.\//, ''))) {
    throw new Error(`${pkg.name}@${version} does not ship its bundle patch in "files"`)
  }
  if ((manifest.engines?.dsh ?? manifest.dsh?.engines?.dsh) !== pkg.engines?.dsh) {
    throw new Error(`${pkg.name}@${version} declares a different engines.dsh than this checkout`)
  }
  const published = Date.parse(packument.time?.[version])
  if (!Number.isFinite(published)) throw new Error(`npm registry has no publish time for ${pkg.name}@${version}`)
  const distTags = Object.fromEntries(
    Object.entries(packument['dist-tags'] ?? {}).filter(([, target]) => target === version),
  )
  return {
    publishTimestamp: Math.floor(published / 1000),
    source: { type: 'npm', ...(registry === 'https://registry.npmjs.org' ? {} : { registry }) },
    distTags: Object.keys(distTags).length > 0 ? distTags : undefined,
  }
}

/** Absolute URL used to resolve relative references while validating. */
function indexUrl(manifest) {
  const repository = new URL(webRepositoryUrl(manifest))
  const [owner, repo] = repository.pathname.split('/').filter(Boolean)
  return `https://raw.githubusercontent.com/${owner}/${repo}/main/index.json`
}

/** Read one UTF-8 file from a committed tree. */
function gitShow(commit, path) {
  try {
    return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8' })
  } catch {
    throw new Error(`${path} does not exist at ${commit}`)
  }
}

/** One-line summary of the validated index. */
function printSummary(index) {
  for (const plugin of index.plugins) {
    const version = plugin.versions[0]
    console.log(`${plugin.name}@${version.version} ${version.source.type} ${plugin.title?.en ?? plugin.name}`)
  }
}
