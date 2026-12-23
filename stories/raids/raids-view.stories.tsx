import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { RaidsView } from '@/components/raids/raids-view'
import { LOADED_AT, offlineFinder, readyFinder } from '../../tests/fixtures/raids'

const meta: Meta<typeof RaidsView> = {
  title: 'Raids/RaidsView',
  component: RaidsView,
  parameters: { nextjs: { appDirectory: true, navigation: { pathname: '/raids' } } },
  args: {
    finder: readyFinder(),
    sentences: Promise.resolve({ '9501': 'Your roguelike regulars would settle in quickly here.' }),
    loadedAt: LOADED_AT,
    startRaid: async () => ({ ok: true, startedAt: new Date().toISOString() }),
    cancelRaid: async () => ({ ok: true }),
    dontSuggest: async () => ({ ok: true }),
  },
}

export default meta

type Story = StoryObj<typeof meta>

export const Live: Story = {}

/** The list is up while the model is still writing. */
export const SentencesPending: Story = {
  args: { sentences: new Promise(() => {}) },
}

export const CutAndPartial: Story = {
  args: { finder: readyFinder({ poolSize: 240, isPartial: true }) },
}

export const Offline: Story = {
  args: { finder: offlineFinder() },
}

export const Empty: Story = {
  args: { finder: readyFinder({ candidates: [] }) },
}

export const TwitchUnavailable: Story = {
  args: { finder: { status: 'unavailable' } },
}

export const RaidRefused: Story = {
  args: { startRaid: async () => ({ ok: false, code: 'refused' }) },
}
