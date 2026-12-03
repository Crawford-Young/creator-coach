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

// The subsets a connector actually writes — the /content filters offer only
// these, and the URL parser drops any other value, because filtering on a type
// or platform nothing ingests is always empty. twitch.ts writes 'vod' and
// 'clip'; youtube-type.ts classifies uploads as 'video' or 'short'. Add
// 'stream' (or a platform) here in the same change that makes a connector
// write it.

export const INGESTED_PLATFORMS = ['twitch', 'youtube'] as const satisfies readonly Platform[]

export const INGESTED_CONTENT_TYPES = [
  'video',
  'short',
  'vod',
  'clip',
] as const satisfies readonly ContentType[]
