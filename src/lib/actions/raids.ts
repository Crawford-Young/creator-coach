'use server'

import { z } from 'zod'
import {
  cancelRaidFor,
  excludeChannelFor,
  startRaidFor,
  suggestChannelAgainFor,
} from '@/lib/raids/commands'
import type { RaidActionFailure, RaidActionResult, RaidStartResult } from '@/lib/raids/messages'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'

// Every export is a POST endpoint anyone signed in can call with any payload:
// whose channel raids comes from the session, never from the input.

interface ChannelInput {
  readonly broadcasterId: string
}

const channelInputSchema = z.object({ broadcasterId: z.string().regex(/^\d{1,20}$/) })

/**
 * Runs `command` as the signed-in creator. An ended session is an answer, so the
 * page can say so; a thrown error would reach it as "no answer".
 */
async function asCreator<Result>(
  command: (creatorId: string) => Promise<Result>,
): Promise<Result | RaidActionFailure> {
  let creatorId: string
  try {
    creatorId = (await requireCreator()).id
  } catch (error) {
    if (error instanceof UnauthorizedError) return { ok: false, code: 'signed_out' }
    throw error
  }
  return command(creatorId)
}

export async function startRaid(input: ChannelInput): Promise<RaidStartResult> {
  return asCreator((creatorId) =>
    startRaidFor(creatorId, channelInputSchema.parse(input).broadcasterId),
  )
}

export async function cancelRaid(): Promise<RaidActionResult> {
  return asCreator(cancelRaidFor)
}

export async function dontSuggestChannel(input: ChannelInput): Promise<RaidActionResult> {
  return asCreator((creatorId) =>
    excludeChannelFor(creatorId, channelInputSchema.parse(input).broadcasterId),
  )
}

export async function suggestChannelAgain(input: ChannelInput): Promise<RaidActionResult> {
  return asCreator((creatorId) =>
    suggestChannelAgainFor(creatorId, channelInputSchema.parse(input).broadcasterId),
  )
}
