import type { Metadata } from 'next'
import { LegalPage, LegalSection } from '@/components/legal/legal-page'

export const metadata: Metadata = { title: 'Terms' }

/** Describes the code, and promises nothing beyond it. */
export default function TermsPage(): React.JSX.Element {
  return (
    <LegalPage current="terms">
      <LegalSection title="What the app does">
        <p>
          Creator Coach collects figures from your Twitch and YouTube channels and shows them as
          totals, charts and a library of your content. It also suggests channels to raid or to make
          content with.
        </p>
      </LegalSection>

      <LegalSection title="Your account">
        <p>
          You sign in with a Twitch account. The dashboard opens once you have signed in and
          finished onboarding, which asks about you and your content and saves your answers.
        </p>
        <p>
          The dashboard shows the data of the account you signed in with. Another creator’s content
          item shows as not found.
        </p>
      </LegalSection>

      <LegalSection title="Your channels">
        <p>
          The app starts or cancels a raid on Twitch when you press the button for it. That is the
          only thing it can change on Twitch or YouTube: every other permission it asks for is
          read-only.
        </p>
        <p>
          Suggestions, and the messages the app drafts, can be wrong. Some are written by Claude, an
          AI model.
        </p>
      </LegalSection>

      <LegalSection title="The figures">
        <p>
          The dashboard shows saved figures. A sync that updates them runs once a day, in the hour
          after 06:00 UTC.
        </p>
        <p>
          If Twitch or Google stops accepting the app’s access to an account, the sync skips that
          account and the dashboard asks you to reconnect it.
        </p>
      </LegalSection>
    </LegalPage>
  )
}
