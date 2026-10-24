import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import http from 'node:http'
import net from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import test from 'node:test'

// Small behavior checks based on the upstream fixes. Dangerous stream failures
// run in separate processes with a short deadline and a limited JS heap.
// https://github.com/advisories/GHSA-mrhx-c7xc-m3w5
// https://github.com/advisories/GHSA-27r3-jxmh-p828
// https://github.com/advisories/GHSA-w74x-v6f9-j3xg
// https://github.com/advisories/GHSA-xhq7-xmqj-769h
// https://github.com/advisories/GHSA-wjr9-j795-jxcr
// https://github.com/advisories/GHSA-333x-w4r6-6crp
// https://github.com/advisories/GHSA-f72v-6w45-q472
// https://github.com/advisories/GHSA-xjj6-f33q-929c
// https://github.com/advisories/GHSA-4qv8-2p9j-2685

const require = createRequire(import.meta.url)
const file = fileURLToPath(import.meta.url)
const repo = resolve(dirname(file), '..')
const cases = {
  zodFrontend: () => checkZod(join(repo, 'frontend/node_modules/zod')),
  zodBackend: () => checkZod(join(repo, 'backend/node_modules/zod')),
  bodyParser1: () => checkBodyParser(join(repo, 'backend/node_modules/body-parser')),
  bodyParser2: () => checkBodyParser(join(repo, 'backend/node_modules/@modelcontextprotocol/sdk/node_modules/body-parser')),
  fastUriEncodedScheme: () => {
    const uri = require(join(repo, 'backend/node_modules/fast-uri'))
    assert.notEqual(uri.normalize('%6Aavascript:alert(1)'), 'javascript:alert(1)')
    assert.notEqual(uri.parse('%6Aavascript:alert(1)').scheme, 'javascript')
  },
  fastUriRelativePath: () => {
    const uri = require(join(repo, 'backend/node_modules/fast-uri'))
    assert.equal(uri.normalize('../x'), '../x')
  },
  fastUriHost: () => {
    const uri = require(join(repo, 'backend/node_modules/fast-uri'))
    assert.ok(uri.parse('http://a@b@evil.example/').error)
  },
  fastUriSuffix: () => {
    const uri = require(join(repo, 'backend/node_modules/fast-uri'))
    const suffix = uri.serialize({ scheme: 'https', path: 'javascript:alert(1)' }, { reference: 'suffix' })
    assert.doesNotMatch(suffix, /^javascript:/i)
  },
  undiciSri: checkUndiciSri,
  undiciEncoding: checkUndiciEncoding,
  undiciEventSource: checkUndiciEventSource
}

function checkZod (modulePath) {
  const { z } = require(modulePath)
  let visited = 0
  const schema = z.array(z.string().superRefine(() => { visited++ })).max(2)
  const result = schema.safeParse(['a', 'b', 'c'])
  assert.equal(result.success, false)
  assert.equal(result.error.issues[0].code, 'too_big')
  assert.equal(visited, 0, 'oversized input must be rejected before visiting elements')
}

async function checkBodyParser (modulePath) {
  const parse = require(modulePath).json()
  const body = Buffer.concat([
    zlib.gzipSync(Buffer.from('{"a":1}')),
    Buffer.from([0]),
    Buffer.alloc(100 * 1024, 0x58)
  ])
  let client
  const server = http.createServer((req, res) => {
    parse(req, res, (error) => {
      if (error) {
        res.statusCode = 400
        res.end(error.message)
        return
      }
      assert.deepEqual(req.body, { a: 1 })
      res.end('ok')
    })
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const result = await new Promise((resolveResult, reject) => {
      client = http.request({
        host: '127.0.0.1', port: server.address().port, method: 'POST', path: '/', agent: false,
        headers: {
          'Content-Type': 'application/json', 'Content-Encoding': 'gzip',
          'Content-Length': body.length
        }
      }, (response) => {
        let content = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => { content += chunk })
        response.on('end', () => resolveResult({ status: response.statusCode, content }))
        response.on('error', reject)
      })
      client.on('error', reject)
      client.end(body)
    })
    assert.deepEqual(result, { status: 200, content: 'ok' })
    await new Promise((resolveWait) => setTimeout(resolveWait, 250))
  } finally {
    client?.destroy()
    server.close()
  }
}

async function checkUndiciSri () {
  const { fetch } = require(join(repo, 'node_modules/undici'))
  const digest = createHash('sha256').update('trusted').digest('base64')
  let requests = 0
  const server = http.createServer((req, res) => { requests++; res.end('tampered') })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    await assert.rejects(
      fetch(`http://127.0.0.1:${server.address().port}`, { integrity: `SHA256-${digest}` }),
      (error) => error instanceof TypeError && error.cause?.message === 'integrity mismatch'
    )
    assert.equal(requests, 1, 'integrity rejection must follow a received response')
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

async function checkUndiciEncoding () {
  const { fetch, Client } = require(join(repo, 'node_modules/undici'))
  const response = Buffer.from(
    'HTTP/1.1 200 OK\r\n' +
    `Content-Encoding: ${Array(6).fill('gzip').join(', ')}\r\n` +
    'Content-Length: 1\r\nConnection: close\r\n\r\n'
  )
  let requests = 0
  const server = net.createServer((socket) => socket.once('data', () => { requests++; socket.end(response) }))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const client = new Client(`http://127.0.0.1:${server.address().port}`)
    try {
      await assert.rejects(
        fetch(`http://127.0.0.1:${server.address().port}`, { dispatcher: client }),
        (error) => error instanceof TypeError && /too many content-encodings in response: 6/.test(error.cause?.message ?? '')
      )
      assert.equal(requests, 1, 'encoding rejection must follow the crafted response')
      await new Promise((resolveWait) => setTimeout(resolveWait, 100))
    } finally {
      await client.close()
    }
  } finally {
    server.close()
  }
}

async function checkUndiciEventSource () {
  const { EventSourceStream } = require(join(repo, 'node_modules/undici/lib/web/eventsource/eventsource-stream.js'))
  const stream = new EventSourceStream({ maxEventSize: 128 })
  const error = await new Promise((resolveError) => {
    stream.once('error', resolveError)
    stream.write(Buffer.from('data:\n'.repeat(1025)), (streamError) => resolveError(streamError))
  })
  assert.ok(error, 'pending SSE event must bound retained data fields')
  stream.destroy()
}

if (process.argv[2] === '--case') {
  const name = process.argv[3]
  assert.ok(Object.hasOwn(cases, name), `unknown regression case: ${name}`)
  await cases[name]()
} else {
  for (const name of Object.keys(cases)) {
    test(`dependency security: ${name}`, () => {
      const result = spawnSync(process.execPath, ['--max-old-space-size=64', file, '--case', name], {
        timeout: 5000,
        maxBuffer: 64 * 1024,
        encoding: 'utf8',
        env: { ...process.env, NODE_NO_WARNINGS: '1' }
      })
      assert.equal(result.error, undefined, `${name}: ${result.error?.message}`)
      assert.equal(result.signal, null, `${name}: killed by ${result.signal}`)
      assert.equal(result.status, 0, `${name}: ${result.stderr.trim()}`)
    })
  }
}
