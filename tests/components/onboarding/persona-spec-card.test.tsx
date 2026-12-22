import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { INITIAL_STATE } from '@/components/onboarding/persona-fields'
import { PersonaSpecCard } from '@/components/onboarding/persona-spec-card'

function valueOf(label: string): HTMLElement {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement
}

describe('PersonaSpecCard', () => {
  it('says what is still missing', () => {
    render(<PersonaSpecCard state={INITIAL_STATE} />)

    expect(screen.getByText('Your archetype')).toBeInTheDocument()
    expect(screen.getByText('Your main draw')).toBeInTheDocument()
    for (const label of ['Audience', 'Anchor', 'Rotation', 'Schedule', 'Platform']) {
      expect(valueOf(label)).toHaveTextContent('Not set yet')
    }
    expect(valueOf('Wildcard dial')).toHaveTextContent('5/10')
    expect(screen.queryByRole('list', { name: 'Tone words' })).toBeNull()
    expect(document.querySelector('blockquote')).toBeNull()
  })

  it('shows the answers, joining only the ones that are filled', () => {
    render(
      <PersonaSpecCard
        state={{
          ...INITIAL_STATE,
          archetype: 'The Mentor',
          mainDraw: 'Honest tutorials',
          description: 'Beginner devs',
          servesWho: 'New coders',
          anchorName: 'Deep dives',
          toneWords: 'warm, warm',
          sampleLines: 'Slowly, now\nSecond line',
          wildcardDial: '',
        }}
      />,
    )

    expect(screen.getByText('The Mentor')).toBeInTheDocument()
    expect(valueOf('Audience')).toHaveTextContent('Beginner devs · New coders')
    expect(valueOf('Anchor')).toHaveTextContent(/^Deep dives$/)
    expect(valueOf('Wildcard dial')).toHaveTextContent('–/10')
    const tones = screen.getByRole('list', { name: 'Tone words' })
    expect(within(tones).getAllByRole('listitem')).toHaveLength(2)
    expect(document.querySelector('blockquote')).toHaveTextContent(/^Slowly, now$/)
  })
})
