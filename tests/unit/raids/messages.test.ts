import { describe, expect, it } from 'vitest'
import { RAID_ERROR_MESSAGE, cancelErrorForStatus, startErrorForStatus } from '@/lib/raids/messages'

describe('RAID_ERROR_MESSAGE', () => {
  it.each(Object.entries(RAID_ERROR_MESSAGE))('%s is a plain sentence', (_code, message) => {
    expect(message).toMatch(/^[A-Z].*\.$/)
    expect(message).not.toMatch(/[\u2013\u2014]/)
    expect(message).not.toMatch(/\b[45]\d\d\b/)
  })

  it('says a refused raid may be a block or a channel setting', () => {
    expect(RAID_ERROR_MESSAGE.refused).toMatch(/blocked/)
    expect(RAID_ERROR_MESSAGE.refused).toMatch(/accept(ing)? raids/)
  })

  it('says nothing was sent only when that is known', () => {
    expect(RAID_ERROR_MESSAGE.not_sent).toMatch(/no raid request was sent/)
    expect(RAID_ERROR_MESSAGE.not_sent).not.toMatch(/sign in|reconnect/i)
    expect(RAID_ERROR_MESSAGE.failed).not.toMatch(/sent|sign in|reconnect/i)
  })

  it('names the raid limit', () => {
    expect(RAID_ERROR_MESSAGE.rate_limited).toMatch(/10 raid requests every 10 minutes/)
  })
})

describe('status mapping', () => {
  it.each([
    [400, 'refused'],
    [401, 'reauth'],
    [409, 'already_raiding'],
    [429, 'rate_limited'],
    [404, 'failed'],
    [500, 'failed'],
  ])('starting: %i is %s', (status, code) => {
    expect(startErrorForStatus(status)).toBe(code)
  })

  it.each([
    [401, 'reauth'],
    [404, 'no_pending_raid'],
    [429, 'rate_limited'],
    [400, 'failed'],
    [500, 'failed'],
  ])('canceling: %i is %s', (status, code) => {
    expect(cancelErrorForStatus(status)).toBe(code)
  })
})
