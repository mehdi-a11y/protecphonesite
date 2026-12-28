// Lancer : node --test server/   (fausse API locale, n'appelle jamais Yalidine)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createYalidineClient, createCache, parseRetryAfter } from './yalidine-client.js'

async function fakeApi(t, handler) {
  const hits = []
  const server = http.createServer((req, res) => { hits.push(Date.now()); handler(req, res, hits.length) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  return { hits, baseUrl: `http://127.0.0.1:${server.address().port}/v1/` }
}
const ok = (_req, res) => res.end('{"data":[]}')

test('espace les appels simultanés', async (t) => {
  const { hits, baseUrl } = await fakeApi(t, ok)
  const c = createYalidineClient({ baseUrl, minIntervalMs: 100 })
  await Promise.all(Array.from({ length: 6 }, () => c.request('x')))
  assert.equal(hits.length, 6)
  assert.ok(hits[5] - hits[0] >= 450, `${hits[5] - hits[0]} ms`)
})

test('plafond par minute : abandonne sans appeler si l\'attente est trop longue', async (t) => {
  const { hits, baseUrl } = await fakeApi(t, ok)
  const c = createYalidineClient({ baseUrl, minIntervalMs: 0, maxPerMinute: 2 })
  await c.request('x'); await c.request('x')
  await assert.rejects(c.request('x', { maxWaitMs: 50 }), { code: 'YALIDINE_BUSY' })
  assert.equal(hits.length, 2)
})

test('respecte Retry-After après un 429 puis reprend', async (t) => {
  const { hits, baseUrl } = await fakeApi(t, (req, res, n) => {
    if (n === 1) { res.writeHead(429, { 'Retry-After': '1' }); return res.end('{}') }
    ok(req, res)
  })
  const c = createYalidineClient({ baseUrl, minIntervalMs: 0 })
  await assert.rejects(c.request('x'), { code: 'YALIDINE_RATE_LIMITED' })
  await assert.rejects(c.request('x'), { code: 'YALIDINE_RATE_LIMITED' })
  assert.equal(hits.length, 1)
  await new Promise((r) => setTimeout(r, 1100))
  assert.equal((await c.request('x')).ok, true)
})

test('accès désactivé : plus aucun appel', async (t) => {
  const { hits, baseUrl } = await fakeApi(t, (_req, res) => {
    res.writeHead(429)
    res.end('{"error":{"message":"API access disabled due to repeated quota violations","code":429}}')
  })
  const c = createYalidineClient({ baseUrl, minIntervalMs: 0 })
  for (let i = 0; i < 5; i++) await assert.rejects(c.request('x'), { code: 'YALIDINE_DISABLED', status: 503 })
  assert.equal(hits.length, 1)
})

test('cache : partage les appels simultanés et retient les échecs', async () => {
  let calls = 0
  const good = createCache({ ttlMs: 1000 })
  await Promise.all([1, 2, 3].map(() => good('a', async () => ++calls)))
  assert.equal(calls, 1)
  const bad = createCache({ ttlMs: 1000, failureTtlMs: 1000 })
  const fail = async () => { calls++; throw new Error('non') }
  await assert.rejects(bad('a', fail)); await assert.rejects(bad('a', fail))
  assert.equal(calls, 2)
})

test('Retry-After : secondes, date, absent', () => {
  assert.equal(parseRetryAfter('3'), 3000)
  assert.equal(parseRetryAfter('Thu, 01 Jan 1970 00:00:10 GMT', 4000), 6000)
  assert.equal(parseRetryAfter(null), null)
})
