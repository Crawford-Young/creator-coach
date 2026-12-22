import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { INITIAL_STATE } from '@/components/onboarding/persona-fields'
import { PersonaSpecCard } from '@/components/onboarding/persona-spec-card'

const meta: Meta<typeof PersonaSpecCard> = {
  title: 'Onboarding/PersonaSpecCard',
  component: PersonaSpecCard,
  decorators: [
    (Story) => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
}

export default meta

type Story = StoryObj<typeof meta>

export const Empty: Story = { args: { state: INITIAL_STATE } }

export const Filled: Story = {
  args: {
    state: {
      ...INITIAL_STATE,
      mainDraw: 'Honest tutorials',
      archetype: 'The Mentor',
      description: 'Beginner devs',
      servesWho: 'New coders',
      anchorName: 'Deep dives',
      anchorMode: 'long-form',
      rotation: 'news, tips',
      toneWords: 'warm, direct',
      sampleLines: 'Let us dig in, slowly',
      timezone: 'America/New_York',
      weeklySchedule: 'Mon and Wed',
      platformType: 'YouTube',
      handle: '@mentor',
    },
  },
}
