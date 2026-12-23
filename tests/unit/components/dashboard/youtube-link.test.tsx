import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { YouTubeLinkError } from '@/components/dashboard/youtube-link'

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

  it.each(['1', 'anything else'])('says how to try again for %s', (code) => {
    render(<YouTubeLinkError code={code} />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      "YouTube didn't connect. Try again with the Google account that owns your channel, and allow everything Google asks for.",
    )
  })
})
