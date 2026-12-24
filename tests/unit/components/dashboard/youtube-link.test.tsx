import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ConnectYouTubeCard, YouTubeLinkError } from '@/components/dashboard/youtube-link'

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

describe('YouTubeLinkError', () => {
  it('renders nothing when no attempt failed', () => {
    const { container } = render(<YouTubeLinkError code={null} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('names the account to use when another channel is connected', () => {
    render(<YouTubeLinkError code="different_channel" />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'That Google account has a different YouTube channel from the one connected here, so nothing changed. Try again with the Google account that owns the connected channel.',
    )
  })

  it('says that someone else connected the channel, and not who', () => {
    render(<YouTubeLinkError code="channel_taken" />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'That YouTube channel is already connected to another Creator Coach account, so nothing changed. Sign in with that account to see its numbers, or connect a different channel.',
    )
  })

  it('does not blame the Google account for a failure on our side', () => {
    render(<YouTubeLinkError code="our_side" />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      "YouTube didn't connect because of a problem on our side. Try again in a few minutes.",
    )
  })

  it.each(['1', 'anything else'])('says how to try again for %s', (code) => {
    render(<YouTubeLinkError code={code} />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      "YouTube didn't connect. Try again with the Google account that owns your channel, and allow everything Google asks for.",
    )
  })
})
