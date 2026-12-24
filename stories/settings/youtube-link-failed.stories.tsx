import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { YoutubeLinkFailed } from '@/components/settings/youtube-link-failed'

const meta: Meta<typeof YoutubeLinkFailed> = {
  title: 'Settings/YoutubeLinkFailed',
  component: YoutubeLinkFailed,
}

export default meta

type Story = StoryObj<typeof meta>

/** Access was refused, or the Google account has no channel. */
export const Failed: Story = { args: { flag: '1' } }

/** Another channel is already connected. */
export const DifferentChannel: Story = { args: { flag: 'different_channel' } }

/** Someone else already connected this channel. */
export const ChannelTaken: Story = { args: { flag: 'channel_taken' } }

/** Our database or Google's token service refused; another try right away would not help. */
export const OurSide: Story = { args: { flag: 'our_side' } }
