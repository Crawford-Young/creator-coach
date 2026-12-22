import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { Sparkline } from '@/components/ui/chart/sparkline'
import type { ChartPoint } from '@/components/ui/chart/segment'

const DAY_MS = 86400000

function point(t: number, v: number | null): ChartPoint {
  return { t, v }
}

describe('Sparkline', () => {
  it('renders one <path> per segment, each with a non-empty d attribute', () => {
    const points = [
      point(0, 10),
      point(DAY_MS, 20),
      point(2 * DAY_MS, null),
      point(3 * DAY_MS, 30),
      point(4 * DAY_MS, 40),
    ]
    const { container } = render(<Sparkline points={points} color="red" />)

    const paths = container.querySelectorAll('path')
    expect(paths).toHaveLength(2)
    paths.forEach((path) => {
      expect(path.getAttribute('d')).toBeTruthy()
    })
  })

  it('geometry attrs are numeric/%, never calc()', () => {
    const points = [point(0, 10), point(DAY_MS, 20), point(2 * DAY_MS, 30)]
    const { container } = render(<Sparkline points={points} color="red" width={80} height={24} />)

    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('viewBox')).toMatch(/^0 0 \d+(\.\d+)? \d+(\.\d+)?$/)

    const path = container.querySelector('path')
    expect(path?.getAttribute('d')).not.toContain('calc(')

    for (const attr of ['width', 'height']) {
      // style-driven sizing must never be a calc() expression
      expect(svg?.style.getPropertyValue(attr)).not.toContain('calc(')
    }
  })

  it('sets aria-hidden on the svg', () => {
    const points = [point(0, 10), point(DAY_MS, 20)]
    const { container } = render(<Sparkline points={points} color="red" />)

    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('empty points render an empty-state placeholder — no path, no crash', () => {
    const { container } = render(<Sparkline points={[]} color="red" width={80} height={24} />)

    expect(container.querySelector('path')).toBeNull()

    const placeholder = container.querySelector('line')
    expect(placeholder).toBeTruthy()
    expect(placeholder?.getAttribute('stroke-dasharray')).toBe('2,2')
    expect(Number(placeholder?.getAttribute('y1'))).toBe(12)
    expect(Number(placeholder?.getAttribute('y2'))).toBe(12)
  })

  // Unreachable from the Overview today, since a metric with no reading at all
  // produces no delta and so no card row. Defensive: a series of pure gaps is
  // data-shaped, not absent, and drawing nothing would read as a broken
  // component rather than as "no readings in this window".
  it('an all-null series renders the same dashed baseline as no points at all', () => {
    const points = [point(0, null), point(DAY_MS, null)]
    const { container } = render(<Sparkline points={points} color="red" width={80} height={24} />)

    expect(container.querySelector('path')).toBeNull()
    expect(container.querySelector('circle')).toBeNull()

    const placeholder = container.querySelector('line')
    expect(placeholder?.getAttribute('stroke-dasharray')).toBe('2,2')
    expect(Number(placeholder?.getAttribute('y1'))).toBe(12)
  })

  it('a lone reading is a round-capped dot, wider than a line', () => {
    const points = [point(0, null), point(DAY_MS, 10), point(2 * DAY_MS, null)]
    const { container } = render(<Sparkline points={points} color="red" />)

    const dot = container.querySelector('path')
    expect(dot).toHaveAttribute('stroke-linecap', 'round')
    expect(dot).toHaveAttribute('stroke-width', '4')
    expect(dot?.getAttribute('d')).not.toContain('NaN')
  })

  it('fills its column without thickening the line', () => {
    const points = [point(0, 10), point(DAY_MS, 20)]
    const { container } = render(<Sparkline points={points} color="red" />)

    expect(container.querySelector('svg')).toHaveAttribute('preserveAspectRatio', 'none')
    expect(container.querySelector('path')).toHaveAttribute('vector-effect', 'non-scaling-stroke')
  })
})
