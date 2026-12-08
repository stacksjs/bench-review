import type { Server, Subprocess } from 'bun'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

/**
 * preview.ts's /api proxy, run for real against a stand-in API.
 *
 * The API trusts the forwarding headers of a loopback peer, and the proxy is
 * one. So the proxy has to write those headers itself, from what it saw, the
 * way rpx does in production. It passed the caller's own X-Forwarded-For on
 * unchanged, so each new made-up address bought a fresh rate-limit budget,
 * sign-in attempts included.
 *
 * It also passed on the API's Content-Encoding after fetch() had unzipped the
 * body, so the browser dropped every compressed response.
 */

const ROOT = join(import.meta.dir, '..', '..')

let api: Server
let preview: Subprocess
let base = ''

/** A port nothing is listening on right now. */
function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(null) })
  const port = probe.port as number
  probe.stop(true)
  return port
}

beforeAll(async () => {
  api = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const path = new URL(req.url).pathname
      if (path === '/api/compressed') {
        return new Response(Bun.gzipSync(JSON.stringify({ judges: ['Ann L. Aiken'] })), {
          headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
        })
      }
      // Echo back what the API was told about the caller.
      return Response.json({
        forwardedFor: req.headers.get('x-forwarded-for'),
        realIp: req.headers.get('x-real-ip'),
        forwardedHost: req.headers.get('x-forwarded-host'),
        forwardedProto: req.headers.get('x-forwarded-proto'),
      })
    },
  })

  const port = freePort()
  base = `http://127.0.0.1:${port}`
  preview = Bun.spawn(['bun', 'preview.ts', String(port)], {
    cwd: ROOT,
    env: { ...process.env, API_ORIGIN: `http://127.0.0.1:${api.port}` },
    stdout: 'ignore',
    stderr: 'ignore',
  })

  // Wait for it to answer, up to ten seconds.
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${base}/api/echo`)
      return
    }
    catch {
      await Bun.sleep(100)
    }
  }
  throw new Error('preview.ts did not start')
})

afterAll(() => {
  preview?.kill()
  api?.stop(true)
})

describe('preview.ts /api proxy', () => {
  test('tells the API the address it saw, not one the caller wrote', async () => {
    const res = await fetch(`${base}/api/echo`, {
      headers: { 'X-Forwarded-For': '203.0.113.7', 'X-Real-IP': '203.0.113.8' },
    })
    const seen = await res.json() as Record<string, string | null>
    expect(seen.forwardedFor).toBe('127.0.0.1')
    expect(seen.realIp).toBe('127.0.0.1')
  })

  test('a caller with no forwarding headers is still named', async () => {
    const seen = await (await fetch(`${base}/api/echo`)).json() as Record<string, string | null>
    expect(seen.forwardedFor).toBe('127.0.0.1')
  })

  test('the host and scheme are the ones the request came in on', async () => {
    const res = await fetch(`${base}/api/echo`, {
      headers: { 'X-Forwarded-Host': 'attacker.example', 'X-Forwarded-Proto': 'https' },
    })
    const seen = await res.json() as Record<string, string | null>
    expect(seen.forwardedHost).toBe(new URL(base).host)
    expect(seen.forwardedProto).toBe('http')
  })

  test('a compressed API response arrives readable', async () => {
    const res = await fetch(`${base}/api/compressed`, { headers: { 'Accept-Encoding': 'gzip' } })
    expect(res.headers.get('content-encoding')).toBeNull()
    expect(await res.json()).toEqual({ judges: ['Ann L. Aiken'] })
  })
})
