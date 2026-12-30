import { useId, type ReactNode } from 'react'
import Link from 'next/link'
import { BrandMark } from '@/components/shell/brand-mark'

const PAGES = {
  privacy: { title: 'Privacy', href: '/privacy' },
  terms: { title: 'Terms', href: '/terms' },
} as const

const LINK_CLASS =
  'text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground'

export interface LegalPageProps {
  readonly current: keyof typeof PAGES
  readonly children: ReactNode
}

export function LegalPage({ current, children }: LegalPageProps): React.JSX.Element {
  const other = PAGES[current === 'privacy' ? 'terms' : 'privacy']

  return (
    <main className="mx-auto max-w-2xl space-y-8 px-4 py-8 md:py-12">
      <header className="space-y-4">
        <Link href="/" aria-label="Creator Coach home" className="inline-block rounded">
          <BrandMark size={40} />
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{PAGES[current].title}</h1>
      </header>
      {children}
      <nav aria-label="Legal" className="flex gap-4 border-t border-border pt-4">
        <Link href={other.href} className={LINK_CLASS}>
          {other.title}
        </Link>
        {/* True signed in or out, so the page stays static. */}
        <Link href="/" className={LINK_CLASS}>
          Back to Creator Coach
        </Link>
      </nav>
    </main>
  )
}

export interface LegalSectionProps {
  readonly title: string
  readonly children: ReactNode
}

export function LegalSection({ title, children }: LegalSectionProps): React.JSX.Element {
  const headingId = useId()

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 text-sm leading-6 text-muted-foreground [&_code]:font-mono [&_code]:text-xs [&_code]:break-words [&_code]:text-foreground [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5"
    >
      <h2 id={headingId} className="text-base font-medium text-foreground">
        {title}
      </h2>
      {children}
    </section>
  )
}
