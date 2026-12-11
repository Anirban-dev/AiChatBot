import {
  getWindowStamp,
  getWindowTTLSeconds,
  formatPeriodLabel,
  type WindowPeriod,
} from '../src/utils/windowHelper'

describe('getWindowStamp', () => {
  // Wednesday, 6 May 2026 10:30 local time.
  const date = new Date(2026, 4, 6, 10, 30, 0)

  it.each<[WindowPeriod, string]>([
    ['hourly', '2026-05-06-10'],
    ['daily', '2026-05-06'],
    ['weekly', '2026-W19'],
    ['monthly', '2026-05'],
  ])('formats %s windows', (period, expected) => {
    expect(getWindowStamp(date, period)).toBe(expected)
  })
})

describe('getWindowTTLSeconds', () => {
  const date = new Date(2026, 4, 6, 10, 30, 0)

  it('expires hourly keys shortly after the hour ends', () => {
    // 30 minutes remaining + 10 minute safety buffer.
    expect(getWindowTTLSeconds(date, 'hourly')).toBe(2400)
  })

  it('never returns less than the 10 minute buffer', () => {
    const endOfHour = new Date(2026, 4, 6, 10, 59, 59, 999)
    expect(getWindowTTLSeconds(endOfHour, 'hourly')).toBe(660)
  })

  it('uses the end of the day, week, and month', () => {
    expect(getWindowTTLSeconds(date, 'daily')).toBeGreaterThan(48_000)
    expect(getWindowTTLSeconds(date, 'daily')).toBeLessThanOrEqual(49_200 + 1)

    // Week starts on Monday; 6 May 2026 is a Wednesday.
    expect(getWindowTTLSeconds(date, 'weekly')).toBeGreaterThan(394_000)
    expect(getWindowTTLSeconds(date, 'weekly')).toBeLessThanOrEqual(394_800 + 1)

    expect(getWindowTTLSeconds(date, 'monthly')).toBeGreaterThan(2_208_000)
    expect(getWindowTTLSeconds(date, 'monthly')).toBeLessThanOrEqual(2_209_200 + 1)
  })
})

describe('formatPeriodLabel', () => {
  it.each<[WindowPeriod, string]>([
    ['hourly', 'hr'],
    ['daily', 'day'],
    ['weekly', 'week'],
    ['monthly', 'month'],
  ])('labels %s as %s', (period, expected) => {
    expect(formatPeriodLabel(period)).toBe(expected)
  })
})
