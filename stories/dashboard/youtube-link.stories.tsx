import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ConnectYouTubeCard } from '@/components/dashboard/youtube-link'

const meta: Meta<typeof ConnectYouTubeCard> = {
  title: 'Dashboard/YouTubeLink',
  component: ConnectYouTubeCard,
}

export default meta

type Story = StoryObj<typeof meta>

/** No YouTube channel connected yet. */
export const Connect: Story = {}
