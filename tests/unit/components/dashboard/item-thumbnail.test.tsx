import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ItemThumbnail } from '@/components/dashboard/item-thumbnail'

const SIZE = { width: 320, height: 180 }

function thumbnail(url: string): React.JSX.Element {
  return <ItemThumbnail url={url} display={SIZE} source={SIZE} />
}

describe('ItemThumbnail', () => {
  it('swaps an image that fails to load for the plain block, until the item changes', () => {
    const { container, rerender } = render(thumbnail('https://i.ytimg.com/vi/one/hq.jpg'))

    fireEvent.error(container.querySelector('img')!)
    expect(screen.getByTestId('thumbnail-placeholder')).toBeInTheDocument()

    rerender(thumbnail('https://i.ytimg.com/vi/two/hq.jpg'))
    expect(container.querySelector('img')).toBeInTheDocument()
  })
})
