import type { Metadata } from 'next'
import { LegalPage, LegalSection } from '@/components/legal/legal-page'

export const metadata: Metadata = { title: 'Privacy' }

/** Describes the code. A change to a scope, a stored field or a cookie changes this page. */
export default function PrivacyPage(): React.JSX.Element {
  return (
    <LegalPage current="privacy">
      <LegalSection title="Signing in with Twitch">
        <p>Twitch is the only way to sign in. Signing in asks Twitch for these permissions:</p>
        <ul>
          <li>
            <code>openid</code> and <code>user:read:email</code>, for your Twitch user ID, name,
            email address and profile picture.
          </li>
          <li>
            <code>moderator:read:followers</code>, for your follower total.
          </li>
          <li>
            <code>channel:read:subscriptions</code>, for your subscriber total and subscriber
            points.
          </li>
          <li>
            <code>user:read:follows</code>, to see which channels you follow.
          </li>
          <li>
            <code>channel:manage:raids</code>, to start and cancel raids from your channel.
          </li>
        </ul>
        <p>
          The app also reads your past broadcasts and your channel’s clips, with their view counts.
          For a clip, Twitch also returns the name of the person who made it.
        </p>
      </LegalSection>

      <LegalSection title="Raids and collabs">
        <p>
          The app starts or cancels a raid only when you press the button for it. When you use Raids
          &amp; collabs, it asks Twitch for:
        </p>
        <ul>
          <li>
            whether you are live, your viewer count and your category, and your own channel’s title,
            tags, language and posted stream schedule;
          </li>
          <li>the channels you follow, and which of them are live;</li>
          <li>other live channels in your category and language;</li>
          <li>
            public details of the channels it might suggest: title, category, tags, language,
            content labels and posted stream schedule.
          </li>
        </ul>
        <p>
          Twitch can also tell the app when another channel raids you, with that channel’s name and
          viewer count.
        </p>
      </LegalSection>

      <LegalSection title="What is sent to Claude">
        <p>
          Raids &amp; collabs can use Claude, an AI model made by Anthropic, to say why a channel
          fits yours, draft an intro message and read your streaming hours. The app never sends the
          intro: you copy it. For these, it sends Anthropic:
        </p>
        <ul>
          <li>
            from your onboarding answers, who your content is for, your tone words, your sample
            lines, and your voice dos and don’ts;
          </li>
          <li>
            your weekly schedule answer and your timezone, when you have no schedule posted on
            Twitch;
          </li>
          <li>
            each suggested channel’s name, category, stream title and tags, the ID of its stream or
            channel, and the categories you share.
          </li>
        </ul>
        <p>The app does not add your name, your email address or your channel figures.</p>
      </LegalSection>

      <LegalSection title="Connecting YouTube">
        <p>
          YouTube is connected separately, through Google. It asks for two read-only permissions,{' '}
          <code>youtube.readonly</code> and <code>yt-analytics.readonly</code>. With them the app
          reads:
        </p>
        <ul>
          <li>
            your channel’s ID, title, creation date, subscriber count and view count, and the ID of
            its uploads list;
          </li>
          <li>
            your uploads, with their titles, publish dates, thumbnails, live status, durations, view
            counts, like counts and comment counts, and the other details YouTube returns with them,
            such as descriptions and tags;
          </li>
          <li>
            your channel’s daily watch time, average view duration and subscribers gained. Each time
            you connect or reconnect YouTube, it reads past days too.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="What is stored">
        <p>The app stores the following in a MongoDB database:</p>
        <ul>
          <li>your name, email address and profile picture address from Twitch;</li>
          <li>your sign-in sessions;</li>
          <li>
            your answers to every onboarding question: what you make and who for; your content
            pillars; your tone, sample lines, dos and don’ts; your values and philosophy; your
            timezone, weekly schedule and collab availability; your energy patterns, rest needs and
            burnout triggers; and your main platform, its handle and where your clips go;
          </li>
          <li>
            each connected account’s ID, handle and granted permissions, its access and refresh
            tokens and when they expire, when it was first connected, when you last signed in with
            it or reconnected it, whether it needs reconnecting, for Twitch the ID and state of the
            request to be told about raids, and for YouTube the ID of your uploads list;
          </li>
          <li>
            your videos, broadcasts and clips, with everything Twitch or YouTube returned about
            each, which for a clip includes who made it;
          </li>
          <li>dated measurements of your channels and of those items;</li>
          <li>
            raids you start here: the channel, your viewer count, and when you started or canceled
            it;
          </li>
          <li>raids you receive: the channel that raided you, its viewer count and when;</li>
          <li>the channels you chose not to have suggested;</li>
          <li>
            the live channels the raid finder listed for you, each time: name, login, channel ID,
            category and its ID, viewer count, language and when;
          </li>
          <li>the streaming hours Claude read from your weekly schedule answer.</li>
        </ul>
        <p>
          Signing out deletes that session. The app does not delete the other data on its own, and
          it has no button for deleting it. Server logs can include the ID the app gives you, the ID
          of a connected account and, when something fails, details of the error and the request,
          such as a video’s ID.
        </p>
      </LegalSection>

      <LegalSection title="Daily sync">
        <p>
          A scheduled job runs once a day, in the hour after 06:00 UTC. For each connected account
          that does not need reconnecting, it reads channel figures, updates the details of your
          uploads and broadcasts, looks for new items, and measures the 50 newest clips and the 50
          newest other items.
        </p>
        <p>
          When recording raids you receive is switched on for this site, the job also asks Twitch to
          keep telling the app about them. It does this for accounts that need reconnecting too, so
          the app can go on recording those raids after its access has expired or was removed.
        </p>
      </LegalSection>

      <LegalSection title="Cookies and browser storage">
        <ul>
          <li>A session cookie holds a random token that keeps you signed in.</li>
          <li>Signing in with Twitch sets further cookies that carry out and protect that step.</li>
          <li>
            Connecting YouTube sets a cookie that protects that step. It expires after ten minutes.
          </li>
          <li>Local storage remembers whether you collapsed the sidebar.</li>
          <li>
            Local storage remembers the theme you choose. Until you choose one, the dark theme is
            used.
          </li>
          <li>
            Unsaved setup answers are kept in the browser tab’s storage, so a reload does not lose
            them. They go once your setup is confirmed as saved there. Otherwise they stay, even
            after you sign out, until the browser clears the tab’s storage, normally when you close
            it.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Analytics">
        <p>
          The site’s pages include Vercel Web Analytics, which tracks page views, and Vercel Speed
          Insights, which tracks web vitals and other performance metrics.
        </p>
      </LegalSection>

      <LegalSection title="Thumbnails">
        <p>
          Video thumbnails come from YouTube and Twitch image servers. This site fetches and resizes
          them, so your browser asks this site for them rather than YouTube or Twitch.
        </p>
      </LegalSection>
    </LegalPage>
  )
}
