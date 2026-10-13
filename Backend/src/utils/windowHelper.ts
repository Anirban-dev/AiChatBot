import {
  format,
  startOfHour, startOfDay, startOfWeek, startOfMonth,
  endOfHour, endOfDay, endOfWeek, endOfMonth,
} from 'date-fns'

export type WindowPeriod = 'hourly' | 'daily' | 'weekly' | 'monthly'

export function getWindowStamp(date: Date = new Date(), period: WindowPeriod = 'hourly'): string {
  switch (period) {
    case 'hourly': return format(date, 'yyyy-MM-dd-HH')
    case 'daily': return format(date, 'yyyy-MM-dd')
    case 'weekly': return format(date, "yyyy-'W'II")
    case 'monthly': return format(date, 'yyyy-MM')
  }
}

export function getWindowTTLSeconds(date: Date = new Date(), period: WindowPeriod = 'hourly'): number {
  const endOfWindow = (() => {
    switch (period) {
      case 'hourly': return endOfHour(date)
      case 'daily': return endOfDay(date)
      case 'weekly': return endOfWeek(date, { weekStartsOn: 1 })
      case 'monthly': return endOfMonth(date)
    }
  })()

  const diffSec = Math.max(60, Math.ceil((endOfWindow.getTime() - date.getTime()) / 1000))
  return diffSec + 600
}

export function formatPeriodLabel(period: WindowPeriod = 'hourly'): string {
  switch (period) {
    case 'hourly': return 'hr'
    case 'daily': return 'day'
    case 'weekly': return 'week'
    case 'monthly': return 'month'
  }
}
