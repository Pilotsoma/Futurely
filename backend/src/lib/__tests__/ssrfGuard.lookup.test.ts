import http from 'http'
import type { AddressInfo } from 'net'
import { assertRedirectTargetAllowed, publicOnlyLookup, SSRF_BLOCKED_CODE } from '../ssrfGuard'

function lookup(hostname: string, all: boolean): Promise<{ err: NodeJS.ErrnoException | null; address: unknown }> {
  return new Promise(resolve => {
    publicOnlyLookup(hostname, { all }, (err, address) => resolve({ err, address }))
  })
}

describe('publicOnlyLookup', () => {
  it('refuses a name that resolves to loopback', async () => {
    const { err } = await lookup('localhost', false)
    expect(err?.code).toBe(SSRF_BLOCKED_CODE)
  })

  it('refuses in all-addresses mode too (used by autoSelectFamily)', async () => {
    const { err } = await lookup('localhost', true)
    expect(err?.code).toBe(SSRF_BLOCKED_CODE)
  })

  it('stops an agent from connecting to a private address', async () => {
    const server = http.createServer((_req, res) => res.end('reached'))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const agent = new http.Agent({ lookup: publicOnlyLookup })
    try {
      const outcome = await new Promise<string>(resolve => {
        http
          .get({ host: 'localhost', port, agent }, res => resolve(`status ${res.statusCode}`))
          .on('error', (e: NodeJS.ErrnoException) => resolve(String(e.code)))
      })
      expect(outcome).toBe(SSRF_BLOCKED_CODE)
    } finally {
      agent.destroy()
      server.close()
    }
  })
})

describe('assertRedirectTargetAllowed', () => {
  it.each(['169.254.169.254', '127.0.0.1', '10.1.2.3', '[::1]', 'localhost', 'metadata.google.internal'])(
    'blocks a redirect to %s',
    host => {
      expect(() => assertRedirectTargetAllowed(host)).toThrow(expect.objectContaining({ code: SSRF_BLOCKED_CODE }))
    },
  )

  it('allows a public host name (its address is checked at connect time)', () => {
    expect(() => assertRedirectTargetAllowed('homeaccess.example.org')).not.toThrow()
  })

  it('allows a public IP literal', () => {
    expect(() => assertRedirectTargetAllowed('8.8.8.8')).not.toThrow()
  })
})
