import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { CollabFrame } from '@/components/collab/collab-frame'
import { CollabSkeleton } from '@/components/collab/collab-skeleton'
import { CollabView } from '@/components/collab/collab-view'
import { LOADED_AT, readyCollab } from '../../tests/fixtures/collab'

const meta: Meta<typeof CollabView> = {
  title: 'Collab/CollabView',
  component: CollabView,
  parameters: { nextjs: { appDirectory: true, navigation: { pathname: '/raids' } } },
  args: {
    finder: readyCollab({ poolSize: 40 }),
    sentences: Promise.resolve({ '501': 'Your regulars also like long roguelike runs.' }),
    intros: Promise.resolve({ '501': 'Hey Nova, fancy a squad night with us?' }),
    loadedAt: LOADED_AT,
  },
  render: (args) => (
    <CollabFrame>
      <CollabView {...args} />
    </CollabFrame>
  ),
}

export default meta

type Story = StoryObj<typeof meta>

export const Ranked: Story = {}

/** The list is up, and Copy intro works, while the model is still writing. */
export const DraftsPending: Story = {
  args: { sentences: new Promise(() => {}), intros: new Promise(() => {}) },
}

export const StillLearning: Story = {
  args: { finder: readyCollab({ isLearning: true, ownHours: { status: 'missing' } }) },
}

export const Empty: Story = { args: { finder: readyCollab({ picks: [], poolSize: 0 }) } }

export const TwitchUnavailable: Story = { args: { finder: { status: 'unavailable' } } }

export const SignInRefused: Story = { args: { finder: { status: 'reauth' } } }

export const UnknownTimeZone: Story = {
  args: { finder: readyCollab({ timeZone: 'UTC', unknownTimeZone: 'Narnia' }) },
}

export const Loading: Story = {
  render: () => (
    <CollabFrame>
      <CollabSkeleton />
    </CollabFrame>
  ),
}
