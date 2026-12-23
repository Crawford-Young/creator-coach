import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { TrendChart, type TrendSeries } from '@/components/ui/chart/trend-chart'
import { SERIES_COLOR } from '@/components/ui/chart/series-color'
import type { ChartPoint } from '@/components/ui/chart/segment'

const DAY_MS = 86400000

// The stubbed pointer rect is exactly the viewBox width, so a clientX in the
// test reads as a viewBox unit with no scaling arithmetic.
const RECT_WIDTH = 640
const RECT_LEFT = 0
const MARGIN_LEFT = 56
const PLOT_WIDTH = 568
const LAST_DAY_INDEX = 6

function day(index: number): number {
  return index * DAY_MS
}

function series(
  id: TrendSeries['id'],
  label: string,
  values: readonly (number | null)[],
): TrendSeries {
  const points: ChartPoint[] = values.map((v, index) => ({ t: day(index), v }))
  return { id, label, points }
}

// twitch has a gap on day 2 (two segments); youtube is unbroken (one segment).
const TWITCH = series('twitch', 'Twitch followers', [100, 110, null, 130, 140, 150, 160])
const YOUTUBE = series('youtube', 'YouTube subscribers', [50, 55, 60, 65, 70, 75, 80])

function renderChart(props: Partial<React.ComponentProps<typeof TrendChart>> = {}) {
  return render(
    <TrendChart title="Audience growth" series={[TWITCH, YOUTUBE]} range="7d" {...props} />,
  )
}

function getSvg(container: HTMLElement): SVGSVGElement {
  const svg = container.querySelector('svg')
  if (svg === null) throw new Error('expected an svg to be rendered')
  return svg
}

/**
 * happy-dom reports an all-zero getBoundingClientRect (so does a real browser
 * before layout), which the component treats as "not measurable yet". Giving
 * the svg a real rect is what lets a pointer test exercise the hover path.
 */
function giveSvgASize(svg: SVGSVGElement): void {
  svg.getBoundingClientRect = (): DOMRect =>
    ({
      x: RECT_LEFT,
      y: 0,
      left: RECT_LEFT,
      top: 0,
      right: RECT_LEFT + RECT_WIDTH,
      bottom: 200,
      width: RECT_WIDTH,
      height: 200,
      toJSON: () => ({}),
    }) as DOMRect
}

// clientX that lands on a given day of a 7-point series.
function clientXForDay(index: number): number {
  return MARGIN_LEFT + (PLOT_WIDTH * index) / LAST_DAY_INDEX
}

function hoverDay(svg: SVGSVGElement, index: number): void {
  giveSvgASize(svg)
  fireEvent.pointerMove(svg, { clientX: clientXForDay(index), clientY: 100 })
}

function crosshair(container: HTMLElement): Element | null {
  return container.querySelector('[data-testid="trend-crosshair"]')
}

/** The line above the plot: the day, then each series' value. */
function reading(): string | null {
  return screen.getByTestId('trend-reading').textContent
}

function stubObserver(): { resize: (width: number) => void; disconnect: () => void } {
  let notify: (entries: readonly { contentRect: { width: number } }[]) => void
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect = disconnect
      observe = vi.fn()
      constructor(callback: typeof notify) {
        notify = callback
      }
    },
  )
  return {
    resize: (width) => act(() => notify([{ contentRect: { width } }])),
    disconnect,
  }
}

describe('TrendChart', () => {
  afterEach(() => vi.unstubAllGlobals())

  describe('the year', () => {
    const tickLabels = (container: HTMLElement): (string | null)[] =>
      [...container.querySelectorAll('[data-axis="x"] text')].map((text) => text.textContent)
    const daily = (length: number): TrendSeries =>
      series(
        'twitch',
        'Twitch followers',
        Array.from({ length }, (_, index) => index),
      )

    it('is named wherever a day is, once a month and day can repeat', () => {
      const { container } = renderChart({ series: [daily(1100)], range: 'all' })

      const labels = tickLabels(container)
      expect(labels).toEqual(['Jan 1970', 'Jan 1971', 'Jan 1972', 'Jan 1973'])
      expect(reading()).toBe('Jan 4, 19731,099')
      expect(screen.getByRole('slider')).toHaveAttribute(
        'aria-valuetext',
        'Jan 4, 1973, Twitch followers 1,099',
      )
      expect(screen.getByRole('rowheader', { name: 'Jan 1, 1971' })).toBeInTheDocument()
    })

    it.each([
      [365, 'Dec 31'],
      [366, 'Jan 1, 1971'],
    ])('at %i days the last one reads "%s"', (length, last) => {
      renderChart({ series: [daily(length)], range: 'all' })
      expect(reading()).toBe(`${last}${length - 1}`)
    })

    it('thins its wider labels on a narrow chart', () => {
      const { resize } = stubObserver()
      const { container } = renderChart({ series: [daily(1100)], range: 'all' })
      resize(300)
      // 228px of plot over three years: 76px a year, room for every label.
      expect(tickLabels(container)).toHaveLength(4)
      resize(270)
      expect(tickLabels(container)).toEqual(['Jan 1971', 'Jan 1973'])
    })
  })

  describe('geometry', () => {
    it('renders one <path> per segment across all series, never bridging a gap', () => {
      const { container } = renderChart()

      // twitch: 2 segments (day-2 gap) + youtube: 1 segment.
      const paths = container.querySelectorAll('path')
      expect(paths).toHaveLength(3)
      paths.forEach((path) => {
        expect(path.getAttribute('d')).toBeTruthy()
      })
    })

    it('emits no NaN and no calc() in any geometry attribute', () => {
      const { container } = renderChart()

      const geometryAttrs = ['d', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'x', 'y', 'viewBox']
      container.querySelectorAll('svg, svg *').forEach((element) => {
        geometryAttrs.forEach((name) => {
          const value = element.getAttribute(name)
          if (value === null) return
          expect(value).not.toContain('calc(')
          expect(value).not.toContain('NaN')
        })
      })
    })

    it('strokes each series with its own token colour', () => {
      const { container } = renderChart()

      const strokes = [...container.querySelectorAll('path')].map((path) =>
        path.getAttribute('stroke'),
      )
      expect(strokes).toContain(SERIES_COLOR.twitch)
      expect(strokes).toContain(SERIES_COLOR.youtube)
    })

    it('draws a lone reading between two gaps as a dot', () => {
      const lonely = series('twitch', 'Twitch followers', [null, null, 120, null, 140, 150, null])
      const { container } = renderChart({ series: [lonely] })

      expect(container.querySelectorAll('path')).toHaveLength(1)
      expect(container.querySelector('circle')).toHaveAttribute('r', '3')
    })

    it('keeps coordinates finite when every reading is identical', () => {
      // A dead-flat series gives makeScales a zero-height value extent; the
      // scale must still resolve to real numbers rather than NaN coordinates.
      const flat = series('twitch', 'Twitch followers', [5000, 5000, 5000, 5000])
      const { container } = renderChart({ series: [flat] })

      const d = container.querySelector('path')?.getAttribute('d') ?? ''
      expect(d).toBeTruthy()
      expect(d).not.toContain('NaN')

      const coordinates = [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)]
      expect(coordinates.length).toBeGreaterThan(0)
      coordinates.forEach((match) => {
        expect(Number.isFinite(Number(match[1]))).toBe(true)
        expect(Number.isFinite(Number(match[2]))).toBe(true)
      })
    })
  })

  describe('one day of readings', () => {
    const NOTE = 'One day of readings in this range. A line needs two in a row.'
    const MARGIN_TOP = 8
    // Half of three lines of text-xs, as on a 320px screen.
    const NOTE_HALF_HEIGHT = 24
    const MARKER_RADIUS = 4
    const firstDay = [null, null, null, null, null, null, 120]
    const twitch = series('twitch', 'Twitch followers', firstDay)
    const youtube = series('youtube', 'YouTube subscribers', [
      null,
      null,
      null,
      null,
      null,
      null,
      80,
    ])

    function expectNoteClearOfDots(container: HTMLElement): void {
      const center = parseFloat((screen.getByText(NOTE).parentElement as HTMLElement).style.top)
      for (const circle of container.querySelectorAll('circle')) {
        const dot = MARGIN_TOP + Number(circle.getAttribute('cy'))
        expect(Math.abs(dot - center)).toBeGreaterThanOrEqual(NOTE_HALF_HEIGHT + MARKER_RADIUS)
      }
    }

    it('draws the dot at marker size, in its series colour', () => {
      const { container } = renderChart({ series: [twitch] })

      const dot = container.querySelector('circle')
      expect(dot).toHaveAttribute('r', '4')
      expect(dot).toHaveAttribute('fill', SERIES_COLOR.twitch)
    })

    it('says once, outside the slider, that a line needs two days', () => {
      renderChart({ series: [twitch] })

      const note = screen.getByText(NOTE)
      expect(screen.getAllByText(NOTE)).toHaveLength(1)
      // A slider's children are not read out, nor is anything aria-hidden.
      expect(note.closest('[role="slider"], [aria-hidden="true"]')).toBeNull()
    })

    it('says it once for two series that share the day', () => {
      const { container } = renderChart({ series: [twitch, youtube] })

      expect(screen.getAllByText(NOTE)).toHaveLength(1)
      expect(container.querySelectorAll('circle[r="4"]')).toHaveLength(2)
      expectNoteClearOfDots(container)
    })

    it.each([0, 5, 1234, 12000])('keeps the note clear of a lone %i', (value) => {
      const lone = series('twitch', 'Twitch followers', [null, null, value])
      const { container } = renderChart({ series: [lone] })

      expectNoteClearOfDots(container)
    })

    // One dot a quarter of the way down, or three quarters: no one height clears both.
    it.each([
      [702, 850],
      [750, 898],
    ])('keeps the note clear of the dots at %i and %i', (followers, subscribers) => {
      const { container } = renderChart({
        series: [
          series('twitch', 'Twitch followers', [null, null, followers]),
          series('youtube', 'YouTube subscribers', [null, null, subscribers]),
        ],
      })

      expectNoteClearOfDots(container)
    })

    it('keeps the note out of the y labels and lets the pointer through', () => {
      renderChart({ series: [twitch] })

      const box = screen.getByText(NOTE).parentElement as HTMLElement
      expect(parseFloat(box.style.left)).toBeCloseTo((MARGIN_LEFT / RECT_WIDTH) * 100)
      // Out of the flow, so the card is as tall as its neighbours.
      expect(box).toHaveClass('absolute', 'pointer-events-none')
    })

    it('says nothing once two series have a reading on different days', () => {
      const earlier = series('youtube', 'YouTube subscribers', [null, null, null, null, null, 80])
      const { container } = renderChart({ series: [twitch, earlier] })

      expect(screen.queryByText(NOTE)).toBeNull()
      expect(container.querySelectorAll('circle[r="3"]')).toHaveLength(2)
    })
  })

  describe('axes', () => {
    it('keeps axis furniture recessive and never paints text with a series colour', () => {
      const { container } = renderChart()

      const seriesColours: string[] = [SERIES_COLOR.twitch, SERIES_COLOR.youtube]
      container.querySelectorAll('text').forEach((label) => {
        expect(seriesColours).not.toContain(label.getAttribute('fill'))
      })

      const gridlines = container.querySelectorAll('[data-axis="y"] line')
      expect(gridlines.length).toBeGreaterThan(0)
      gridlines.forEach((gridline) => {
        expect(gridline.getAttribute('stroke')).toBe('var(--border)')
      })
    })

    // The failure this guards: a creator who linked two days into a 90-day
    // window gets an x axis spanning only those two days, so every range preset
    // draws a pixel-identical chart and the picker looks broken. The sr-only
    // table lists all the days, so the two renderings would disagree too.
    it('spans the whole day axis it was given, not just the days carrying a reading', () => {
      const sparse = series('twitch', 'Twitch followers', [null, null, null, null, null, 150, 160])
      const { container } = renderChart({ series: [sparse] })

      const labels = [...container.querySelectorAll('[data-axis="x"] text')].map(
        (node) => node.textContent,
      )
      expect(labels[0]).toBe('Jan 1')
      expect(labels.at(-1)).toBe('Jan 7')
    })

    it('takes its x tick density from the range preset', () => {
      const dense = renderChart({ range: '7d' })
      const denseTicks = dense.container.querySelectorAll('[data-axis="x"] text').length
      dense.unmount()

      const sparse = renderChart({ range: 'all' })
      const sparseTicks = sparse.container.querySelectorAll('[data-axis="x"] text').length

      expect(denseTicks).toBeGreaterThan(sparseTicks)
    })
  })

  describe('legend', () => {
    it('shows a swatch and label per series when there are two or more', () => {
      renderChart()

      const legend = screen.getByRole('list', { name: /series/i })
      const items = within(legend).getAllByRole('listitem')
      expect(items).toHaveLength(2)
      expect(items[0]).toHaveTextContent('Twitch followers')
      expect(items[1]).toHaveTextContent('YouTube subscribers')
    })

    it('leaves the name to the title for a single series', () => {
      renderChart({ series: [TWITCH] })

      expect(screen.getByRole('list', { name: /series/i })).toHaveTextContent(/^160$/)
    })
  })

  describe('accessibility', () => {
    it('hides the svg and exposes the data as a table instead', () => {
      const { container } = renderChart()

      expect(getSvg(container).getAttribute('aria-hidden')).toBe('true')

      const table = screen.getByRole('table')
      expect(within(table).getByText('Audience growth')).toBeTruthy()
    })

    it('gives the table a row per day with each series value', () => {
      renderChart()

      const table = screen.getByRole('table')
      const rows = within(table).getAllByRole('row')
      // 7 day rows + the header row.
      expect(rows).toHaveLength(8)

      const headerCells = within(rows[0]).getAllByRole('columnheader')
      expect(headerCells.map((cell) => cell.textContent)).toEqual([
        'Day',
        'Twitch followers',
        'YouTube subscribers',
      ])

      const firstDay = within(rows[1]).getAllByRole('cell')
      expect(firstDay.map((cell) => cell.textContent)).toEqual(['100', '50'])
    })

    it('marks a gap day as missing rather than inventing a value', () => {
      renderChart()

      const rows = within(screen.getByRole('table')).getAllByRole('row')
      const gapDay = within(rows[3]).getAllByRole('cell')
      expect(gapDay.map((cell) => cell.textContent)).toEqual(['—', '60'])
    })

    it('marks a day a series does not cover at all as missing', () => {
      const shortYoutube = series('youtube', 'YouTube subscribers', [50, 55, 60, 65])
      renderChart({ series: [TWITCH, shortYoutube] })

      const rows = within(screen.getByRole('table')).getAllByRole('row')
      const lastDay = within(rows[rows.length - 1]).getAllByRole('cell')
      expect(lastDay.map((cell) => cell.textContent)).toEqual(['160', '—'])
    })

    it('renders the title as a heading', () => {
      renderChart()

      expect(screen.getByRole('heading', { name: 'Audience growth' })).toBeTruthy()
    })
  })

  describe('hover', () => {
    it('reads the latest day until the pointer moves over the plot', () => {
      const { container } = renderChart()

      expect(reading()).toBe('Jan 7Twitch followers160YouTube subscribers80')
      expect(crosshair(container)).toBeNull()
    })

    it('reports every series reading on the nearest day', () => {
      const { container } = renderChart()

      hoverDay(getSvg(container), 3)

      expect(reading()).toBe('Jan 4Twitch followers130YouTube subscribers65')
    })

    it('marks a series that has a gap on the hovered day', () => {
      const { container } = renderChart()

      hoverDay(getSvg(container), 2)

      expect(reading()).toBe('Jan 3Twitch followers—YouTube subscribers60')
    })

    it('draws a crosshair with numeric coordinates while hovering', () => {
      const { container } = renderChart()

      hoverDay(getSvg(container), 3)

      expect(Number(crosshair(container)?.getAttribute('x1'))).toBeCloseTo(PLOT_WIDTH / 2)
      expect(crosshair(container)).toHaveAttribute('y2', '144')
    })

    it('returns to the latest day when the pointer leaves', () => {
      const { container } = renderChart()
      const svg = getSvg(container)

      hoverDay(svg, 3)
      expect(crosshair(container)).toBeTruthy()

      fireEvent.pointerLeave(svg)
      expect(crosshair(container)).toBeNull()
      expect(reading()).toContain('Jan 7')
    })

    it('goes on with the arrow keys from the hovered day', () => {
      const { container } = renderChart()
      const svg = getSvg(container)
      const slider = screen.getByRole('slider')
      act(() => slider.focus())

      hoverDay(svg, 4)
      fireEvent.pointerLeave(svg)
      fireEvent.keyDown(slider, { key: 'ArrowLeft' })

      expect(reading()).toContain('Jan 4')
    })

    it('holds room for the widest value, so no day moves the plot', () => {
      renderChart({ series: [series('twitch', 'Views', [98_765, null, 7]), YOUTUBE] })

      const [views, subscribers] = within(screen.getByTestId('trend-reading')).getAllByRole(
        'listitem',
      )
      expect(views.lastElementChild).toHaveStyle({ minWidth: '6ch' })
      expect(subscribers.lastElementChild).toHaveStyle({ minWidth: '2ch' })
    })

    it('stays inert when the element has no measurable size', () => {
      const { container } = renderChart()

      // No rect stub: happy-dom reports zeros, as a real browser does pre-layout.
      fireEvent.pointerMove(getSvg(container), { clientX: 300, clientY: 100 })

      expect(crosshair(container)).toBeNull()
      expect(container.innerHTML).not.toContain('NaN')
    })

    it('never captures the pointer — hover only, no click gating', () => {
      const { container } = renderChart()
      const svg = getSvg(container)
      const capture = vi.fn()
      svg.setPointerCapture = capture

      hoverDay(svg, 3)
      fireEvent.pointerDown(svg, { clientX: clientXForDay(3), clientY: 100 })
      fireEvent.pointerUp(svg, { clientX: clientXForDay(3), clientY: 100 })

      expect(capture).not.toHaveBeenCalled()
    })
  })

  describe('touch', () => {
    function tap(svg: SVGSVGElement, index: number): void {
      giveSvgASize(svg)
      const at = { clientX: clientXForDay(index), clientY: 100, pointerType: 'touch' }
      fireEvent.pointerDown(svg, at)
      fireEvent.pointerUp(svg, at)
      fireEvent.pointerLeave(svg, at)
    }

    it('keeps the tapped day until something else is tapped', () => {
      const { container } = renderChart()

      tap(getSvg(container), 1)
      expect(reading()).toBe('Jan 2Twitch followers110YouTube subscribers55')
      // Not every touch is followed by the browser's own focus: a drag is not.
      expect(screen.getByRole('slider')).toHaveFocus()

      fireEvent.blur(screen.getByRole('slider'))
      expect(reading()).toContain('Jan 7')
      expect(crosshair(container)).toBeNull()
    })

    it('leaves focus alone for a mouse', () => {
      const { container } = renderChart()
      fireEvent.pointerUp(getSvg(container), { pointerType: 'mouse' })
      expect(screen.getByRole('slider')).not.toHaveFocus()
    })

    it('takes back the reading when the gesture turns into a page scroll', () => {
      const { container } = renderChart()
      const svg = getSvg(container)
      giveSvgASize(svg)
      const scroll = (index: number): void => {
        const at = { clientX: clientXForDay(index), clientY: 100, pointerType: 'touch' }
        fireEvent.pointerDown(svg, at)
        fireEvent.pointerMove(svg, at)
        fireEvent.pointerCancel(svg, at)
      }

      scroll(4)
      expect(crosshair(container)).toBeNull()

      tap(svg, 1)
      scroll(4)
      expect(reading()).toContain('Jan 2')
      expect(crosshair(container)).toBeTruthy()
    })
  })

  describe('keyboard', () => {
    function slider(): HTMLElement {
      return screen.getByRole('slider', { name: 'Audience growth, by day' })
    }

    it('rests on the latest day and opens there on focus', () => {
      const { container } = renderChart()
      expect(slider()).toHaveAttribute('aria-valuemax', '6')
      expect(slider()).toHaveAttribute('aria-valuenow', '6')
      expect(slider()).toHaveAttribute(
        'aria-valuetext',
        'Jan 7, Twitch followers 160, YouTube subscribers 80',
      )

      fireEvent.focus(slider())
      expect(crosshair(container)).toBeTruthy()

      fireEvent.blur(slider())
      expect(crosshair(container)).toBeNull()
    })

    it.each([
      [['ArrowLeft'], '5'],
      [['ArrowDown', 'ArrowDown'], '4'],
      [['Home'], '0'],
      [['Home', 'ArrowLeft'], '0'],
      [['Home', 'ArrowRight', 'ArrowUp'], '2'],
      [['Home', 'End'], '6'],
      [['ArrowRight'], '6'],
    ])('%j lands on day %s', (keys, expected) => {
      renderChart()
      for (const key of keys) fireEvent.keyDown(slider(), { key })
      expect(slider()).toHaveAttribute('aria-valuenow', expected)
    })

    it('reads out only the series that have a value that day', () => {
      renderChart()
      fireEvent.keyDown(slider(), { key: 'Home' })
      fireEvent.keyDown(slider(), { key: 'ArrowRight' })
      fireEvent.keyDown(slider(), { key: 'ArrowRight' })
      expect(slider()).toHaveAttribute('aria-valuetext', 'Jan 3, YouTube subscribers 60')
    })

    it('leaves every other key to the browser', () => {
      const { container } = renderChart()
      // fireEvent returns false when the handler prevented the default.
      expect(fireEvent.keyDown(slider(), { key: 'Tab' })).toBe(true)
      expect(fireEvent.keyDown(slider(), { key: 'ArrowLeft' })).toBe(false)
      expect(crosshair(container)).toBeTruthy()
    })

    it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])(
      'leaves an arrow with %s held to the browser',
      (modifier) => {
        renderChart()
        expect(fireEvent.keyDown(slider(), { key: 'ArrowLeft', [modifier]: true })).toBe(true)
        expect(slider()).toHaveAttribute('aria-valuenow', '6')
      },
    )

    it('forgets the day when a new range no longer has it', () => {
      const { container, rerender } = renderChart()
      fireEvent.keyDown(slider(), { key: 'Home' })

      const later = { ...YOUTUBE, points: YOUTUBE.points.slice(3) }
      rerender(<TrendChart title="Audience growth" series={[later]} range="7d" />)

      expect(crosshair(container)).toBeNull()
      expect(slider()).toHaveAttribute('aria-valuenow', '3')
    })
  })

  describe('sizing', () => {
    it('draws at the measured width, with fewer day labels when narrow', () => {
      const { resize } = stubObserver()
      const { container } = renderChart()
      const labels = (): number => container.querySelectorAll('[data-axis="x"] text').length
      const wide = labels()

      resize(311)

      expect(getSvg(container)).toHaveAttribute('viewBox', '0 0 311 180')
      expect(labels()).toBeLessThan(wide)
      expect(labels()).toBeGreaterThan(0)
    })

    it('keeps its last size while hidden, and stops observing when it goes', () => {
      const { resize, disconnect } = stubObserver()
      const { container, unmount } = renderChart()

      resize(0)
      expect(getSvg(container)).toHaveAttribute('viewBox', '0 0 640 180')

      unmount()
      expect(disconnect).toHaveBeenCalled()
    })
  })

  describe('axis labels', () => {
    function labels(container: HTMLElement, axis: 'x' | 'y'): (string | null)[] {
      return [...container.querySelectorAll(`[data-axis="${axis}"] text`)].map(
        (node) => node.textContent,
      )
    }

    it('makes room for long values, so they stay inside the card', () => {
      const { container } = renderChart({
        series: [series('youtube', 'Views', [1_200_000_000, 1_900_000_000])],
      })

      expect(labels(container, 'y')).toContain('1,200,000,000')
      // 13 characters of 7px, plus the 8px gap to the plot.
      expect(container.querySelector('svg > g')).toHaveAttribute('transform', 'translate(99,8)')
    })

    it.each([
      { width: 220, range: '30d' as const, days: 30 },
      { width: 220, range: 'all' as const, days: 200 },
      { width: 311, range: '90d' as const, days: 90 },
    ])('keeps day labels apart at $width over $range', ({ width, range, days }) => {
      const { resize } = stubObserver()
      const values = Array.from({ length: days }, (_, index) => 1_234_567 + index)
      const { container } = renderChart({ series: [series('twitch', 'Views', values)], range })

      resize(width)

      const positions = [...container.querySelectorAll('[data-axis="x"] text')].map((node) =>
        Number(node.getAttribute('x')),
      )
      expect(positions.length).toBeGreaterThanOrEqual(2)
      positions.slice(1).forEach((x, index) => {
        expect(x - positions[index]).toBeGreaterThanOrEqual(56)
      })
    })

    it('names each day once when the range holds only a few', () => {
      const { container } = renderChart({
        series: [series('twitch', 'Views', [1, 5, 9])],
        range: 'all',
      })

      expect(labels(container, 'x')).toEqual(['Jan 1', 'Jan 2', 'Jan 3'])
    })

    it.each([
      { values: [0, 0, 0], expected: ['0', '1'] },
      { values: [1, 2, 1], expected: ['1', '2'] },
      { values: [0.2, 0.4, 0.8], expected: ['0.2', '0.4', '0.6', '0.8'] },
    ])('labels $values without a negative or a fractional count', ({ values, expected }) => {
      const { container } = renderChart({ series: [series('twitch', 'Views', values)] })

      expect(labels(container, 'y')).toEqual(expected)
    })
  })

  // Views of 420 to 690 used to dip under the lowest labelled gridline.
  it('starts and ends the y axis on a labelled gridline', () => {
    const { container } = renderChart({
      series: [series('twitch', 'Views', [420, 500, 560, 600, 640, 670, 690])],
    })
    const lines = [...container.querySelectorAll('[data-axis="y"] line')].map((node) =>
      Number(node.getAttribute('y1')),
    )
    expect(Math.max(...lines)).toBe(144)
    expect(Math.min(...lines)).toBe(0)
  })

  describe('value formatting', () => {
    it('groups thousands by default', () => {
      const big = series('twitch', 'Twitch followers', [12000, 12040, 12080])
      renderChart({ series: [big] })

      const rows = within(screen.getByRole('table')).getAllByRole('row')
      expect(within(rows[1]).getAllByRole('cell')[0]).toHaveTextContent('12,000')
    })

    it('uses a supplied formatter for the table and the reading', () => {
      const { container } = renderChart({ formatValue: (value) => `${value} fans` })

      const rows = within(screen.getByRole('table')).getAllByRole('row')
      expect(within(rows[1]).getAllByRole('cell')[0]).toHaveTextContent('100 fans')

      hoverDay(getSvg(container), 3)
      expect(reading()).toContain('130 fans')
    })
  })

  describe('empty state', () => {
    it('says so plainly when every reading is a gap', () => {
      const allGaps = series('twitch', 'Twitch followers', [null, null, null])
      const { container } = renderChart({ series: [allGaps] })

      expect(screen.getByText(/no data/i)).toBeTruthy()
      expect(container.querySelector('path')).toBeNull()
      expect(screen.queryByRole('table')).toBeNull()
    })

    it('says so plainly when there are no series at all', () => {
      const { container } = renderChart({ series: [] })

      expect(screen.getByText(/no data/i)).toBeTruthy()
      expect(container.querySelector('path')).toBeNull()
    })

    it('still names the chart in its empty state', () => {
      renderChart({ series: [] })

      expect(screen.getByRole('heading', { name: 'Audience growth' })).toBeTruthy()
    })
  })
})
