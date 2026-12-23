/*
 * The entries of a resume: jobs, degrees and projects. An entry is one block of the text with the
 * title written in it and the rest beside it. This file is about one entry as it is saved;
 * entry-changes.ts adds, moves and deletes them in the editor.
 */

export const ENTRY_NODE = 'resumeEntry'

/** What an entry has beside its title, in the order it is filled in. Each may be empty. */
export const ENTRY_FIELDS = ['organisation', 'place', 'dates'] as const
export type EntryField = (typeof ENTRY_FIELDS)[number]

/** What to write in the title and each field, shown while it is empty. */
export type EntryHints = Record<'title' | EntryField, string>

export function readEntry(attrs: Record<string, unknown> | undefined): Record<EntryField, string> {
  const read = (field: EntryField) => {
    const value = attrs?.[field]
    return typeof value === 'string' ? value : ''
  }
  return { organisation: read('organisation'), place: read('place'), dates: read('dates') }
}

/**
 * An entry as the assistant reads it: "### Engineer | Acme | Pune | 2022 – 2024". What is missing
 * keeps its place. ai-service/app/prosemirror.py writes stored ones the same way.
 */
export function entryLine(title: string, attrs: Record<string, unknown> | undefined): string {
  const { organisation, place, dates } = readEntry(attrs)
  return `### ${[title, organisation, place, dates].join(' | ')}`
}

/** Such a line taken apart again, with or without its marker; null if it is no entry. */
export function parseEntryLine(line: string): Record<'title' | EntryField, string> | null {
  const parts = line
    .replace(/^\s*#{1,6}\s+/, '')
    .split('|')
    .map((part) => part.trim())
  if (parts.length < 2) return null
  // The place was left out instead of left empty.
  if (parts.length === 3 && /\b(19|20)\d{2}\b/.test(parts[2])) parts.splice(2, 0, '')
  const [title, organisation, place = '', ...dates] = parts
  return { title, organisation, place, dates: dates.filter(Boolean).join(' ') }
}
