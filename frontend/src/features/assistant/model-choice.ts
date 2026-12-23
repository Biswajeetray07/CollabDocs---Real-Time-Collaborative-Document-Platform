import { useSyncExternalStore } from 'react'

/** The models of the menu; the same ids as in ai-service/app/models.py. */
export type ModelId = 'auto' | 'gpt-oss-20b' | 'qwen' | 'gpt-oss-120b' | 'nvidia'

export const models: Record<ModelId, { label: string; hint: string }> = {
  auto: { label: 'Auto', hint: 'Picks one for the task' },
  'gpt-oss-20b': { label: 'GPT-OSS 20B', hint: 'Quick rewrites' },
  qwen: { label: 'Qwen 3.8', hint: 'Summaries, writing' },
  'gpt-oss-120b': { label: 'GPT-OSS 120B', hint: 'Harder questions' },
  nvidia: { label: 'NVIDIA', hint: 'Edits, search, long texts' },
}

export const modelIds = Object.keys(models) as ModelId[]

interface ModelState {
  chosen: ModelId
  /** Models that reached their limit, with when they can be used again: "at 15:40". */
  locked: Partial<Record<ModelId, string>>
}

/** Remembered on this device, for every workspace. */
const STORAGE_KEY = 'collabdocs:assistant-model'

function readChosen(): ModelId {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return modelIds.find((id) => id === stored) ?? 'auto'
  } catch {
    return 'auto'
  }
}

let state: ModelState = { chosen: readChosen(), locked: {} }
const listeners = new Set<() => void>()

function set(change: Partial<ModelState>): void {
  state = { ...state, ...change }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const chosenModel = (): ModelId => state.chosen

export function chooseModel(chosen: ModelId): void {
  set({ chosen })
  try {
    localStorage.setItem(STORAGE_KEY, chosen)
  } catch {
    // Storage blocked: the choice lasts until the page is reloaded.
  }
}

/** Locks a model that reached its limit until it can be used again, and says when that is. */
export function lockModel(id: ModelId, seconds: number): string {
  const when = whenFree(seconds)
  set({ locked: { ...state.locked, [id]: when } })
  setTimeout(() => set({ locked: { ...state.locked, [id]: undefined } }), seconds * 1000)
  return when
}

/** "in less than a minute", "at 15:40" or "tomorrow at 09:10". */
export function whenFree(seconds: number, now = new Date()): string {
  if (seconds <= 60) return 'in less than a minute'
  // A minute later than exact, as the seconds are not shown.
  const free = new Date(now.getTime() + (seconds + 60) * 1000)
  const time = free.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return free.getDate() === now.getDate() ? `at ${time}` : `tomorrow at ${time}`
}

export function useModelChoice(): ModelState {
  return useSyncExternalStore(subscribe, () => state)
}
