import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUrl } from '../src/route.js'
import { INDEXNOW_KEY_PATH } from '../src/indexnow.js'

const parsed = (pathname) =>
  parseUrl(new URL(`https://birds.truter.world${pathname}`))

test('format and KV key selection', () => {
  const cases = [
    ['/', 'home', 'html', '/'],
    ['/.md', 'home', 'md', '/'],
    ['/.json', 'home', 'json', '/'],
    ['/species', 'species-index', 'html', '/species'],
    ['/species.md', 'species-index', 'md', '/species'],
    ['/species.json', 'species-index', 'json', '/species'],
    [
      '/species/coracias-caudatus',
      'species',
      'html',
      '/species/coracias-caudatus',
    ],
    [
      '/species/coracias-caudatus.md',
      'species',
      'md',
      '/species/coracias-caudatus',
    ],
    [
      '/species/coracias-caudatus.json',
      'species',
      'json',
      '/species/coracias-caudatus',
    ],
    ['/families', 'families-index', 'html', '/families'],
    ['/families.json', 'families-index', 'json', '/families'],
    ['/credits', 'credits', 'html', '/credits'],
    ['/sitemap', 'sitemap-page', 'html', '/sitemap'],
    ['/sitemap.md', 'sitemap-page', 'md', '/sitemap'],
    ['/sitemap.json', 'sitemap-page', 'json', '/sitemap'],
    ['/credits.md', 'credits', 'md', '/credits'],
    ['/credits.json', 'credits', 'json', '/credits'],
    ['/facts', 'facts', 'html', '/facts'],
    ['/facts.md', 'facts', 'md', '/facts'],
    ['/facts.json', 'facts', 'json', '/facts'],
    ['/ask-ai', 'ask-ai', 'html', '/ask-ai'],
    ['/ask-ai.md', 'ask-ai', 'md', '/ask-ai'],
    ['/ask-ai.json', 'ask-ai', 'json', '/ask-ai'],
    ['/family/coraciidae', 'family', 'html', '/family/coraciidae'],
    ['/family/coraciidae.md', 'family', 'md', '/family/coraciidae'],
    ['/vocab/colours', 'vocab', 'html', '/vocab/colours'],
    ['/vocab/colours.md', 'vocab', 'md', '/vocab/colours'],
    ['/vocab/colours.json', 'vocab', 'json', '/vocab/colours'],
    ['/robots.txt', 'robots', 'html', '/robots.txt'],
    ['/sitemap.xml', 'sitemap', 'html', '/sitemap.xml'],
    ['/llms.txt', 'llms', 'html', '/llms.txt'],
    [INDEXNOW_KEY_PATH, 'indexnow-key', 'html', INDEXNOW_KEY_PATH],
    ['/style.css', 'style', 'html', '/style.css'],
    ['/app.js', 'script', 'html', '/app.js'],
    ['/identify/sound', 'identify-sound', 'html', '/identify/sound'],
    ['/identify/sound.md', 'identify-sound', 'md', '/identify/sound'],
    ['/identify/sound.json', 'identify-sound', 'json', '/identify/sound'],
    ['/identify.js', 'identify-script', 'html', '/identify.js'],
    ['/identify-worker.js', 'identify-script', 'html', '/identify-worker.js'],
    ['/identify-capture.js', 'identify-script', 'html', '/identify-capture.js'],
    ['/identify', 'not-found', 'html', '/identify'],
    ['/identify/photo', 'identify-photo', 'html', '/identify/photo'],
    ['/identify/photo.md', 'identify-photo', 'md', '/identify/photo'],
    ['/identify/photo.json', 'identify-photo', 'json', '/identify/photo'],
    ['/identify-photo.js', 'identify-script', 'html', '/identify-photo.js'],
    ['/sightings.js', 'identify-script', 'html', '/sightings.js'],
    ['/identify/video', 'not-found', 'html', '/identify/video'],
    ['/.well-known/ard.json', 'ard', 'json', '/.well-known/ard.json'],
    [
      '/.well-known/ai-catalog.json',
      'ai-catalog',
      'json',
      '/.well-known/ai-catalog.json',
    ],
    ['/mcp/server-card', 'server-card', 'json', '/mcp/server-card'],
  ]
  for (const [pathname, kind, format, canonical] of cases) {
    const route = parsed(pathname)
    assert.equal(route.kind, kind, pathname)
    assert.equal(route.format, format, pathname)
    assert.equal(route.pathname, canonical, pathname)
  }
  assert.equal(
    parsed('/species/coracias-caudatus').kvKey,
    'species/coracias-caudatus',
  )
  assert.equal(parsed('/family/accipitridae').kvKey, 'family/accipitridae')
  assert.equal(parsed('/species').kvKey, 'index/species')
  assert.equal(parsed('/families').kvKey, 'index/families')
  assert.equal(parsed('/credits').kvKey, 'index/credits')
  assert.equal(parsed('/facts').kvKey, 'index/facts')
  assert.equal(parsed('/vocab/colours').kvKey, 'vocab/colours')
})

test('image and audio keys, including encoded slashes and rejection of traversal', () => {
  assert.equal(
    parsed('/images/rollers/adult.jpg').objectKey,
    'rollers/adult.jpg',
  )
  assert.equal(parsed('/audio/calls/rattle.mp3').objectKey, 'calls/rattle.mp3')
  assert.equal(parsed('/images/a%2Fb.jpg').objectKey, 'a/b.jpg')
  assert.equal(parsed('/images/../secret').kind, 'not-found')
  assert.equal(parsed('/images/%2e%2e/secret').kind, 'not-found')
  assert.equal(parsed('/audio/foo/../../x').kind, 'not-found')
  assert.equal(parsed('/images/').kind, 'redirect')
})

test('unknown paths and bad slugs are not found, in every format', () => {
  for (const pathname of [
    '/nope',
    '/nope.md',
    '/nope.json',
    '/species/Coracias',
    '/family/Not_a_slug',
    '/vocab/Colours',
  ]) {
    assert.equal(parsed(pathname).kind, 'not-found', pathname)
  }
  assert.equal(parsed('/nope.md').format, 'md')
  assert.equal(parsed('/nope.json').format, 'json')
})

test('trailing slashes redirect to the canonical path', () => {
  const route = parsed('/species/coracias-caudatus/')
  assert.equal(route.kind, 'redirect')
  assert.equal(route.location, '/species/coracias-caudatus')
  assert.equal(parsed('/species/').location, '/species')
})

test('static files are not treated as markdown or json pages', () => {
  assert.equal(parsed('/style.css.md').kind, 'not-found')
  assert.equal(parsed('/robots.txt.json').kind, 'not-found')
  assert.equal(parsed('/.well-known/ard').kind, 'not-found')
  assert.equal(parsed('/.well-known/ard.json.md').kind, 'not-found')
  assert.equal(parsed('/mcp').kind, 'not-found')
})

test('llms.txt is not the home page, including case, slash, and query variants', () => {
  assert.equal(parsed('/llms.txt').kind, 'llms')
  assert.equal(parsed('/llms.txt').format, 'html')
  const upper = parsed('/LLMS.TXT')
  assert.equal(upper.kind, 'redirect')
  assert.equal(upper.location, '/llms.txt')
  assert.equal(parsed('/llms.txt/').kind, 'redirect')
  assert.equal(parsed('/llms.txt/').location, '/llms.txt')
  assert.equal(parsed('/LLMS.TXT/?x=1').location, '/llms.txt?x=1')
  assert.equal(parsed('/llms.txt.md').kind, 'not-found')
  assert.equal(parsed('/llms.txt.md').format, 'md')
  assert.equal(parsed('/.md').kind, 'home')
  assert.equal(parsed('/.md').format, 'md')
})

test('a trailing slash on the ARD manifest redirects to the canonical path', () => {
  const route = parsed('/.well-known/ard.json/')
  assert.equal(route.kind, 'redirect')
  assert.equal(route.location, '/.well-known/ard.json')
})
