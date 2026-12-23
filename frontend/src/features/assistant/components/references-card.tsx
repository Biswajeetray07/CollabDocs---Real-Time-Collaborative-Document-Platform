import { useEffect, useMemo, useRef, useState } from 'react'
import type { JSONContent } from '@tiptap/react'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { paperApi } from '@/features/paper/api'
import { combine, gapsOf, soughtOf, type FoundReference } from '@/features/paper/found-reference'
import { usePaperDetails, useSourceChanges } from '@/features/paper/hooks'
import { linkReferences, type LinkedText } from '@/features/paper/link-references'
import { referenceText } from '@/features/paper/references'
import type { PaperFormat, SourceInput } from '@/features/paper/types'
import { applyChanges, canWriteTo, type EditResult } from '../editor-bridge'
import type { AnswerReferences } from '../types'

/** Crossref answers one search a second. */
const LOOK_UP_PAUSE = 1_100

const askAgain = 'Ask again to link the citations in the text as it is now.'
const problems: Record<Exclude<EditResult, 'done'> | 'partly', [string, string]> = {
  closed: ['Open the paper first', 'The references belong to the paper they were found in.'],
  'read-only': ["You can't edit this paper", 'Ask someone who can to apply them.'],
  changed: ['Sources added, but the text has changed', askAgain],
  'topic-gone': ['Sources added, but the text has changed', askAgain],
  partly: ['Applied, except where the text has changed', askAgain],
}

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

interface ReferencesCardProps {
  workspaceId: string
  documentId: string
  references: AnswerReferences
}

/** The references typed in a paper, to check before they become its sources and citations. */
export function ReferencesCard({ workspaceId, documentId, references }: ReferencesCardProps) {
  const { items, source, places } = references
  const toast = useToast()
  const { data: details } = usePaperDetails(workspaceId, documentId, { enabled: true })
  const { addAll } = useSourceChanges(workspaceId, documentId)
  const [applied, setApplied] = useState(false)
  /** The records that were found, by the index of the reference; null where there is none. */
  const [records, setRecords] = useState<Record<number, SourceInput | null>>({})
  /** References that stay as they were typed although there is a record. */
  const [asTyped, setAsTyped] = useState<ReadonlySet<number>>(new Set())
  const [progress, setProgress] = useState<string | null>(null)
  const lookup = useRef<AbortController | null>(null)
  useEffect(() => () => lookup.current?.abort(), [])

  const blocks = useMemo(
    () => source.children.map((node) => node.toJSON() as JSONContent),
    [source],
  )
  const preview = useMemo(
    () => linkReferences(blocks, places, items, String),
    [blocks, places, items],
  )

  const waiting = items.flatMap((_item, index) => (index in records ? [] : [index]))
  const foundCount = Object.values(records).filter(Boolean).length
  const sourceOf = (index: number) => {
    const record = records[index]
    const typed = items[index].source
    return record && !asTyped.has(index) ? combine(typed, record) : typed
  }

  function stopLookUp() {
    lookup.current?.abort()
    setProgress(null)
  }

  /** One after another; what was found stays if one fails. */
  async function lookUp() {
    const controller = new AbortController()
    lookup.current = controller
    try {
      for (const [at, index] of waiting.entries()) {
        setProgress(`Looking up ${at + 1} of ${waiting.length}`)
        if (at > 0) await new Promise((resolve) => setTimeout(resolve, LOOK_UP_PAUSE))
        if (controller.signal.aborted) return
        const { source: record } = await paperApi.findSource(
          workspaceId,
          documentId,
          soughtOf(items[index]),
          controller.signal,
        )
        if (controller.signal.aborted) return
        setRecords((current) => ({ ...current, [index]: record }))
      }
    } catch (error) {
      if (controller.signal.aborted) return
      toast.error("Couldn't look up the rest", describeError(error))
    }
    setProgress(null)
  }

  /** The sources first: citations need their keys. */
  async function apply() {
    const open = canWriteTo(documentId)
    if (open !== 'done') {
      toast.error(...problems[open])
      return
    }
    let ids: string[]
    try {
      ids = (await addAll.mutateAsync(items.map((_item, index) => sourceOf(index)))).ids
    } catch (error) {
      toast.error("Couldn't add the sources", describeError(error))
      return
    }
    setApplied(true)
    const { changes } = linkReferences(blocks, places, items, (index) => ids[index])
    if (changes.length === 0) {
      toast.success('Sources added', 'Type @ in the text to cite them.')
      return
    }
    const result = applyChanges(documentId, { source, changes })
    if (result === 'done') {
      toast.success('Sources added and citations linked', 'Ctrl+Z undoes the text, not the sources.')
    } else {
      toast.error(...problems[result])
    }
  }

  return (
    <section
      aria-label="References of the paper"
      className="flex flex-col overflow-hidden rounded-card ring-1 ring-line ring-inset"
    >
      {/* Focusable, so the keyboard can scroll it. */}
      <ol tabIndex={0} className="flex max-h-96 flex-col divide-y divide-line-soft overflow-y-auto px-3">
        {items.map((item, index) => (
          <Entry
            key={index}
            item={item}
            source={sourceOf(index)}
            record={records[index]}
            usesRecord={!asTyped.has(index)}
            onUseRecord={(use) =>
              setAsTyped((current) => {
                const next = new Set(current)
                if (use) next.delete(index)
                else next.add(index)
                return next
              })
            }
            isCited={preview.cited.has(index)}
            format={details?.format ?? 'IEEE'}
          />
        ))}
      </ol>
      <div className="flex flex-col items-start gap-2 border-t border-line-soft p-3">
        <Summary preview={preview} />
        {foundCount > 0 && (
          <p className="text-caption text-ink-muted">
            Found the records of {foundCount} of {items.length}. Check them before you apply.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={applied ? 'secondary' : 'primary'}
            disabled={progress !== null}
            loading={addAll.isPending}
            onClick={() => void apply()}
          >
            {applied ? 'Apply again' : 'Apply'}
          </Button>
          {progress !== null ? (
            <Button size="sm" variant="secondary" onClick={stopLookUp}>
              Stop
            </Button>
          ) : (
            waiting.length > 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={addAll.isPending}
                onClick={() => void lookUp()}
              >
                Look up missing details
              </Button>
            )
          )}
          <span role="status" className="text-caption text-ink-muted">
            {progress}
          </span>
        </div>
        {waiting.length > 0 && (
          <p className="text-caption text-ink-faint">
            Looking up sends the titles or DOIs to Crossref and DataCite, nothing else of the paper.
          </p>
        )}
      </div>
    </section>
  )
}

interface EntryProps {
  item: FoundReference
  /** As it will be added. */
  source: SourceInput
  /** Undefined until it was looked up; null if there is none. */
  record: SourceInput | null | undefined
  usesRecord: boolean
  onUseRecord: (use: boolean) => void
  isCited: boolean
  format: PaperFormat
}

function Entry({ item, source, record, usesRecord, onUseRecord, isCited, format }: EntryProps) {
  const gaps = gapsOf(source)
  const isShortened = /\bet al\b/i.test(item.original) && !(record && usesRecord)
  const hints = [
    gaps.length > 0 && `Missing: ${gaps.join(', ')}`,
    isShortened && 'Only the authors before “et al.” are known',
    item.isLong && 'May be more than one reference',
  ].filter(Boolean)

  return (
    <li className="flex flex-col gap-1 py-2.5">
      <p className="text-small wrap-anywhere text-ink-strong">
        {item.number !== null && <span className="text-ink-muted">[{item.number}] </span>}
        {referenceText({ id: '', ...source }, format)
          .map(({ text }) => text)
          .join('')}
      </p>
      {hints.map((hint) => (
        <p key={String(hint)} className="text-caption text-amber-deep">
          {hint}
        </p>
      ))}
      {!isCited && <p className="text-caption text-ink-muted">No citation in the text points to it</p>}
      {record && (
        <label className="flex cursor-pointer items-center gap-2 text-caption text-ink-muted">
          <input
            type="checkbox"
            className="size-3.5 flex-none accent-primary"
            checked={usesRecord}
            onChange={(event) => onUseRecord(event.target.checked)}
          />
          Use the details that were found
        </label>
      )}
      {record === null && <p className="text-caption text-ink-muted">No record found</p>}
      <details>
        <summary className="cursor-pointer text-caption text-ink-muted">As typed</summary>
        <p className="mt-1 text-caption wrap-anywhere text-ink-muted">{item.original}</p>
      </details>
    </li>
  )
}

/** What applying does to the text, and what it leaves for you. */
function Summary({ preview: { linked, unlinked, left, keepsList } }: { preview: LinkedText }) {
  return (
    <>
      <p className="text-caption text-ink-muted">
        {keepsList
          ? 'No numbered citation in the text points to these, so the typed list stays. They are added to the sources, for you to cite.'
          : `${counted(linked, 'citation')} in the text will be linked. The typed list goes: the paper writes its own, in its format.`}
      </p>
      <TextList label="Not linked, please cite these yourself" texts={unlinked} />
      <TextList label="Stays under “References”" texts={left} />
    </>
  )
}

function TextList({ label, texts }: { label: string; texts: string[] }) {
  if (texts.length === 0) return null
  return (
    <details>
      <summary className="cursor-pointer text-caption font-medium text-amber-deep">
        {label} ({texts.length})
      </summary>
      <ul className="mt-1 flex max-h-40 flex-col gap-1 overflow-y-auto text-caption wrap-anywhere text-ink-muted">
        {texts.map((text, index) => (
          <li key={index}>{text}</li>
        ))}
      </ul>
    </details>
  )
}
