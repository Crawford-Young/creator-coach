import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ConnectYouTubeCard } from '@/components/dashboard/youtube-link'

describe('ConnectYouTubeCard', () => {
  it('says what Creator Coach can read, and that it changes nothing', () => {
    render(<ConnectYouTubeCard />)

    expect(
      screen.getByText(
        "See your YouTube numbers here too: watch time first, then subscribers and views with the next daily update. Creator Coach can read your channel, videos and stats, but can't change them.",
      ),
    ).toBeInTheDocument()
  })
})
