import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ConnectYouTubeCard, YouTubeLinkError } from '@/components/dashboard/youtube-link'

const meta: Meta<typeof ConnectYouTubeCard> = {
  title: 'Dashboard/YouTubeLink',
  component: ConnectYouTubeCard,
}

export default meta

type Story = StoryObj<typeof meta>

/** No YouTube channel connected yet. */
export const Connect: Story = {}

/** Access was refused, or the Google account has no channel. */
export const Failed: Story = {
  render: () => <YouTubeLinkError code="1" />,
}

/** Another channel is already connected. */
export const DifferentChannel: Story = {
  render: () => <YouTubeLinkError code="different_channel" />,
}

/** Someone else already connected this channel. */
export const ChannelTaken: Story = {
  render: () => <YouTubeLinkError code="channel_taken" />,
}
