'use server'

import { z } from 'zod'
import { cancelRaidFor, excludeChannelFor, startRaidFor } from '@/lib/raids/commands'
import type { RaidActionResult, RaidStartResult } from '@/lib/raids/messages'
import { requireCreator } from '@/lib/tenant'

// Every export is a POST endpoint anyone signed in can call with any payload:
// whose channel raids comes from the session, never from the input.

interface ChannelInput {
  readonly broadcasterId: string
}

const channelInputSchema = z.object({ broadcasterId: z.string().regex(/^\d{1,20}$/) })

export async function startRaid(input: ChannelInput): Promise<RaidStartResult> {
  const creator = await requireCreator()
  return startRaidFor(creator.id, channelInputSchema.parse(input).broadcasterId)
}

export async function cancelRaid(): Promise<RaidActionResult> {
  const creator = await requireCreator()
  return cancelRaidFor(creator.id)
}

export async function dontSuggestChannel(input: ChannelInput): Promise<RaidActionResult> {
  const creator = await requireCreator()
  return excludeChannelFor(creator.id, channelInputSchema.parse(input).broadcasterId)
}
