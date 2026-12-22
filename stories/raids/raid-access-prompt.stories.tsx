import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { RaidAccessPrompt } from '@/components/raids/raid-access-prompt'

const meta: Meta<typeof RaidAccessPrompt> = {
  title: 'Raids/RaidAccessPrompt',
  component: RaidAccessPrompt,
}

export default meta

type Story = StoryObj<typeof meta>

export const MissingScopes: Story = { args: { status: 'missing_scopes' } }

export const NoTwitch: Story = { args: { status: 'no_twitch' } }

export const SigninExpired: Story = { args: { status: 'reauth' } }
