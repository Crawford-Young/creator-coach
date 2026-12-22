'use client'

import { useState } from 'react'
import Image from 'next/image'
import { cn } from '@/lib/utils'
import { resolveThumbnail, type ThumbnailSize } from '@/lib/thumbnail'

export interface ItemThumbnailProps {
  readonly url: string | undefined
  /** The size it renders at, 16:9. */
  readonly display: ThumbnailSize
  /** The size asked of a CDN that serves templates; next/image scales it down per density. */
  readonly source: ThumbnailSize
  readonly className?: string
}

/**
 * An item's thumbnail, or a plain block when there is none or it fails to
 * load, as when Twitch deletes a clip. Decorative either way: the title beside it names the item.
 */
export function ItemThumbnail({
  url,
  display,
  source,
  className,
}: ItemThumbnailProps): React.JSX.Element {
  const src = resolveThumbnail(url, source)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (src === null || src === failedSrc) {
    return (
      <span
        data-testid="thumbnail-placeholder"
        aria-hidden="true"
        className={cn('block aspect-video shrink-0 bg-muted', className)}
      />
    )
  }
  return (
    <Image
      src={src}
      alt=""
      width={display.width}
      height={display.height}
      onError={() => setFailedSrc(src)}
      className={cn('aspect-video shrink-0 object-cover', className)}
    />
  )
}
