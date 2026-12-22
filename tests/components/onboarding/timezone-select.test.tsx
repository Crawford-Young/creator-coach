import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TimezoneSelect } from '@/components/onboarding/timezone-select'

function renderSelect(value: string): { readonly onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  render(<TimezoneSelect aria-label="Timezone" value={value} onValueChange={onChange} />)
  return { onChange }
}

describe('TimezoneSelect', () => {
  it('groups cities by region, reads them city first, and leads with UTC', () => {
    renderSelect('Europe/London')
    const select = screen.getByRole('combobox', { name: 'Timezone' })
    expect(select).toHaveValue('Europe/London')
    expect(select).toHaveDisplayValue('London')
    expect(within(select).getAllByRole('option')[0]).toHaveTextContent('UTC')

    const america = within(select).getByRole('group', { name: 'America' })
    expect(within(america).getByRole('option', { name: 'New York' })).toHaveValue(
      'America/New_York',
    )
    expect(within(america).getByRole('option', { name: 'Knox, Indiana' })).toHaveValue(
      'America/Indiana/Knox',
    )
  })

  it.each([
    ['Asia/Calcutta', 'Kolkata'],
    ['Europe/Kiev', 'Kyiv'],
  ])('reads %s by its current name', (zone, label) => {
    renderSelect(zone)
    expect(screen.getByRole('combobox')).toHaveDisplayValue(label)
  })

  it('hands back the zone name, not the label', async () => {
    const { onChange } = renderSelect('UTC')
    await userEvent.selectOptions(screen.getByRole('combobox'), 'New York')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('America/New_York')
  })

  it('keeps showing a saved value the list does not know', () => {
    renderSelect('BST')
    expect(screen.getByRole('combobox')).toHaveValue('BST')
    expect(screen.getAllByRole('option', { name: 'BST' })).toHaveLength(1)
  })

  it('asks for a choice only while there is none', () => {
    renderSelect('')
    expect(screen.getByRole('combobox')).toHaveDisplayValue('Choose a timezone')
  })

  it('renders only the current value on the server, whose zone list can differ', () => {
    const html = renderToString(
      <TimezoneSelect aria-label="Timezone" value="Europe/London" onValueChange={vi.fn()} />,
    )
    expect(html.match(/<option/g)).toHaveLength(1)
    expect(html).toContain('London')
  })
})
