import { describe, expect, it } from 'vitest'
import { plainIntro } from '@/lib/collab/intro'

describe('plainIntro', () => {
  it('names the channel and what you share', () => {
    expect(plainIntro('Nova', ['Hades II', 'Tetris'])).toBe(
      'Hi Nova! We both stream Hades II, and I think our communities would get along. Would you be up for a collab sometime?',
    )
  })

  it('claims nothing in common when nothing is known', () => {
    expect(plainIntro('Nova', [])).toBe(
      'Hi Nova! I think our communities would get along. Would you be up for a collab sometime?',
    )
  })
})
