import express from 'express'
import rateLimit from 'express-rate-limit'
import request from 'supertest'
import { trustedProxyHops } from '../trustProxy'

describe('trustedProxyHops', () => {
  it('trusts no hop when the backend is reached directly (development, QA)', () => {
    expect(trustedProxyHops({ NODE_ENV: 'development' })).toBe(0)
    expect(trustedProxyHops({})).toBe(0)
  })

  it('trusts one hop on hosted platforms', () => {
    expect(trustedProxyHops({ NODE_ENV: 'production' })).toBe(1)
    expect(trustedProxyHops({ VERCEL: '1' })).toBe(1)
    expect(trustedProxyHops({ RENDER: 'true' })).toBe(1)
  })

  it('TRUST_PROXY_HOPS overrides the default', () => {
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: '2', NODE_ENV: 'production' })).toBe(2)
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: '0', VERCEL: '1' })).toBe(0)
  })

  it('ignores a malformed TRUST_PROXY_HOPS', () => {
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: 'true' })).toBe(0)
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: '-1', NODE_ENV: 'production' })).toBe(1)
    expect(trustedProxyHops({ TRUST_PROXY_HOPS: '1.5' })).toBe(0)
  })
})

describe('per-IP rate limit with the default (direct) setting', () => {
  function appWithLimit(hops: number): express.Express {
    const app = express()
    app.set('trust proxy', hops)
    app.use(rateLimit({ windowMs: 60_000, limit: 3, standardHeaders: false, legacyHeaders: false }))
    app.get('/', (req, res) => { res.json({ ip: req.ip }) })
    return app
  }

  it('a client cannot reset its limit by changing X-Forwarded-For', async () => {
    const app = appWithLimit(trustedProxyHops({ NODE_ENV: 'development' }))
    const statuses: number[] = []
    for (let i = 0; i < 5; i++) {
      const r = await request(app).get('/').set('X-Forwarded-For', `203.0.113.${10 + i}`)
      statuses.push(r.status)
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429])
  })

  it('behind one real proxy, the client address is the one that proxy appended', async () => {
    const app = appWithLimit(1)
    const r = await request(app).get('/').set('X-Forwarded-For', '198.51.100.1, 203.0.113.50')
    expect(r.body.ip).toBe('203.0.113.50')
  })
})
