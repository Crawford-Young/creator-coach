import { describe, expect, it } from 'vitest'
import {
  channelHref,
  contentLabelText,
  sizeText,
  uptimeText,
  viewersText,
} from '@/components/raids/raid-text'

const NOW = '2026-12-20T20:00:00.000Z'

describe('uptimeText', () => {
  it.each([
    ['2026-12-20T19:48:00.000Z', '12 min'],
    ['2026-12-20T19:00:00.000Z', '1 h 0 min'],
    ['2026-12-20T16:48:59.000Z', '3 h 11 min'],
    ['2026-12-19T18:00:00.000Z', '26 h 0 min'],
  ])('shows %s as %s', (startedAt, expected) => {
    expect(uptimeText(startedAt, NOW)).toBe(expected)
  })

  it('shows zero when Twitch reports a start just after our clock', () => {
    expect(uptimeText('2026-12-20T20:00:30.000Z', NOW)).toBe('0 min')
  })
})

describe('sizeText', () => {
  it.each([
    [0, '0% of your size'],
    [0.314, '31% of your size'],
    [0.999, '100% of your size'],
    [1, '1x your size'],
    [1.24, '1.2x your size'],
    [1500, '1,500x your size'],
  ])('shows a ratio of %d as %s', (ratio, expected) => {
    expect(sizeText(ratio)).toBe(expected)
  })
})

describe('viewersText', () => {
  it.each([
    [0, '0 viewers'],
    [1, '1 viewer'],
    [1204, '1,204 viewers'],
  ])('counts %d as %s', (viewers, expected) => {
    expect(viewersText(viewers)).toBe(expected)
  })
})

describe('channelHref', () => {
  it('links to the channel on Twitch', () => {
    expect(channelHref('nova_plays')).toBe('https://www.twitch.tv/nova_plays')
  })

  it('encodes a login so it cannot leave the channel path', () => {
    expect(channelHref('../a?b#c')).toBe('https://www.twitch.tv/..%2Fa%3Fb%23c')
  })
})

describe('contentLabelText', () => {
  it.each([
    ['Gambling', 'Gambling'],
    ['MatureGame', 'Mature game'],
    ['DebatedSocialIssuesAndPolitics', 'Debated social issues and politics'],
  ])('turns the Twitch id %s into words', (id, expected) => {
    expect(contentLabelText(id)).toBe(expected)
  })
})
