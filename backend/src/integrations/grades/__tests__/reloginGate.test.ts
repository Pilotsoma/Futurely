import { createReloginGate } from '../reloginGate'

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const COOLDOWN = 15 * 60 * 1000

describe('createReloginGate', () => {
  let clock: number
  const now = (): number => clock
  beforeEach(() => { clock = 1_000_000 })

  it('shares one portal login between parallel requests for the same student', async () => {
    const d = deferred<string>()
    const login = jest.fn(() => d.promise)
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now })
    const calls = [gate.run(7), gate.run(7), gate.run(7), gate.run(7)]
    d.resolve('session-1')
    await expect(Promise.all(calls)).resolves.toEqual(['session-1', 'session-1', 'session-1', 'session-1'])
    expect(login).toHaveBeenCalledTimes(1)
  })

  it('starts a fresh login once the previous one has settled', async () => {
    const login = jest.fn().mockResolvedValueOnce('a').mockResolvedValueOnce('b')
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now })
    await expect(gate.run(7)).resolves.toBe('a')
    await expect(gate.run(7)).resolves.toBe('b')
    expect(login).toHaveBeenCalledTimes(2)
  })

  it('does not retry the stored password for 15 minutes after a failed login', async () => {
    const onFailure = jest.fn()
    const login = jest.fn().mockRejectedValueOnce(new Error('Invalid credentials')).mockResolvedValue('ok')
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now, onFailure })

    await expect(gate.run(7)).resolves.toBeNull()
    expect(onFailure).toHaveBeenCalledWith(7, expect.any(Error))

    clock += COOLDOWN - 1
    await expect(gate.run(7)).resolves.toBeNull()
    expect(login).toHaveBeenCalledTimes(1)

    clock += 1
    await expect(gate.run(7)).resolves.toBe('ok')
    expect(login).toHaveBeenCalledTimes(2)
  })

  it('a failed login reaches every waiting request as null, with one portal call', async () => {
    const d = deferred<string>()
    const login = jest.fn(() => d.promise)
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now })
    const calls = [gate.run(7), gate.run(7)]
    d.reject(new Error('portal 500'))
    await expect(Promise.all(calls)).resolves.toEqual([null, null])
    expect(login).toHaveBeenCalledTimes(1)
  })

  it('clear() lifts the cooldown (the student linked the portal again)', async () => {
    const login = jest.fn().mockRejectedValueOnce(new Error('bad')).mockResolvedValue('ok')
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now })
    await gate.run(7)
    gate.clear(7)
    await expect(gate.run(7)).resolves.toBe('ok')
  })

  it('nothing stored to log in with (null) does not start a cooldown', async () => {
    const login = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('ok')
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now })
    await expect(gate.run(7)).resolves.toBeNull()
    await expect(gate.run(7)).resolves.toBe('ok')
  })

  it('keeps students independent', async () => {
    const login = jest.fn((userId: number) => (userId === 7 ? Promise.reject(new Error('bad')) : Promise.resolve(`s${userId}`)))
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now })
    await expect(gate.run(7)).resolves.toBeNull()
    await expect(gate.run(8)).resolves.toBe('s8')
  })

  it('a login that throws synchronously still clears the in-flight slot', async () => {
    const login = jest.fn<Promise<string | null>, [number]>(() => { throw new Error('sync') })
    const gate = createReloginGate<string>(login, { cooldownMs: COOLDOWN, now })
    await expect(gate.run(7)).resolves.toBeNull()
    gate.clear(7)
    login.mockResolvedValueOnce('ok')
    await expect(gate.run(7)).resolves.toBe('ok')
  })
})
