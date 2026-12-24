import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getPersonaProfile } from '@/lib/persona/get'
import { BrandMark } from '@/components/shell/brand-mark'
import { PersonaWizard } from '@/components/onboarding/persona-wizard'
import { SignoutButton } from '@/components/shell/signout-button'

const MARK_SIZE = 32

export const metadata: Metadata = { title: 'Set up your profile' }

export default async function OnboardingPage(): Promise<React.JSX.Element> {
  const session = await auth()
  if (!session?.user?.id) redirect('/signin')
  const profile = await getPersonaProfile()
  if (profile) redirect('/')

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col gap-8 p-4 md:p-8">
      <div className="flex flex-col gap-4">
        <BrandMark size={MARK_SIZE} />
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Set up your creator profile</h1>
          <p className="text-sm text-muted-foreground">
            Three short chapters. The preview fills in as you go.
          </p>
        </div>
      </div>
      <PersonaWizard key={session.user.id} userId={session.user.id} />
      <div className="text-center">
        <SignoutButton variant="ghost" />
      </div>
    </main>
  )
}
