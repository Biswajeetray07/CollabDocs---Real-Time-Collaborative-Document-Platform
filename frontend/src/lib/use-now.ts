import { useSyncExternalStore } from 'react'

/*
 * One shared clock for countdowns ("Resend code in 0:42"). However many components show a
 * countdown, a single 1-second timer runs, and only while at least one of them is on screen.
 */

const TICK_MS = 1000
const listeners = new Set<() => void>()
let now = wholeSecond()
let timer: ReturnType<typeof setInterval> | null = null

function wholeSecond(): number {
  return Math.floor(Date.now() / TICK_MS) * TICK_MS
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (timer === null) {
    timer = setInterval(() => {
      now = Date.now()
      for (const notify of listeners) notify()
    }, TICK_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

function getSnapshot(): number {
  // While idle the stored time goes stale; catch up (to a whole second, so repeated reads in
  // one render agree) before the first subscriber renders.
  if (timer === null) now = wholeSecond()
  return now
}

/** The current time in milliseconds, updated every second. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot)
}

const MINUTE_MS = 60_000

/**
 * The current time rounded down to the minute: for "5m ago" labels. Shares the clock above,
 * but a component re-renders only when the minute changes.
 */
export function useMinute(): number {
  return useSyncExternalStore(subscribe, () => Math.floor(getSnapshot() / MINUTE_MS) * MINUTE_MS)
}

/** Midnight at the start of today (local time); changes once a day. */
export function useToday(): number {
  return useSyncExternalStore(subscribe, () => new Date(getSnapshot()).setHours(0, 0, 0, 0))
}

/** Whole seconds left until `target` (never negative). */
export function secondsUntil(target: number, from: number): number {
  return Math.max(0, Math.ceil((target - from) / 1000))
}

/** 75 → "1:15", 9 → "0:09". */
export function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** 30 → "30 seconds", 90 → "2 minutes", 7200 → "2 hours" (rounded up). */
export function formatWait(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds} second${totalSeconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(totalSeconds / 60)
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`
  const hours = Math.ceil(minutes / 60)
  return `${hours} hour${hours === 1 ? '' : 's'}`
}
