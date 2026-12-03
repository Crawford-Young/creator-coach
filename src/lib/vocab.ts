import type { ContentType, Platform } from '@/db'

// Runtime mirrors of the Platform and ContentType unions in @/db — zod needs
// an actual value list, not just the type. One home for both, so the query
// layer, the URL parser and the table cannot drift apart. Type-only import:
// this module stays free of the mongodb driver and is safe anywhere.
// tests/unit/vocab.test.ts checks both lists against the exhaustive label maps.

export const PLATFORMS = [
  'twitch',
  'youtube',
  'tiktok',
  'instagram',
] as const satisfies readonly Platform[]

export const CONTENT_TYPES = [
  'video',
  'short',
  'vod',
  'clip',
  'stream',
] as const satisfies readonly ContentType[]
