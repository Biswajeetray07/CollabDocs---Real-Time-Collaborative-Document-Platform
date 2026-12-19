import type { CardId, Tone } from './types'

/**
 * The quick-action cards of the assistant panel, in one list: adding a card is one entry here
 * (plus its prompt in ai-service/app/graph/prompts.py when it is a new card id).
 */

/** Where a card is offered: a document is open, text is selected in it, or no document. */
export type CardPlace = 'document' | 'selection' | 'none'

export type CardIcon =
  | 'summary'
  | 'checklist'
  | 'question'
  | 'pen'
  | 'shorter'
  | 'clearer'
  | 'grammar'
  | 'tone'
  | 'explain'
  | 'comments'
  | 'history'
  | 'search'
  | 'document'

export interface AssistantCard {
  key: string
  label: string
  icon: CardIcon
  place: CardPlace
  /** The card id sent with the request; null for an ordinary question. */
  card: CardId | null
  /**
   * run: sent straight away, with `message` as what you asked.
   * fill: puts the cursor in the input with `placeholder`; your text is sent with `card`.
   * tone: asks for a tone first, then runs.
   */
  mode: 'run' | 'fill' | 'tone'
  message?: string
  placeholder?: string
  /** fill: put before your text, so the agent knows what you want (e.g. "Find in the workspace: "). */
  prefix?: string
  /** Only for people who can edit the document (it writes into it). */
  editorsOnly?: boolean
  /** Under "More" instead of in the grid. */
  more?: boolean
}

export const CARDS: readonly AssistantCard[] = [
  // A document is open.
  {
    key: 'summarise',
    label: 'Summarise',
    icon: 'summary',
    place: 'document',
    card: 'summarise',
    mode: 'run',
    message: 'Summarise this document',
  },
  {
    key: 'action_items',
    label: 'Action items',
    icon: 'checklist',
    place: 'document',
    card: 'action_items',
    mode: 'run',
    message: 'List the action items, decisions and open questions',
  },
  {
    key: 'ask',
    label: 'Ask about this doc',
    icon: 'question',
    place: 'document',
    card: null,
    mode: 'fill',
    placeholder: 'Ask anything about this document…',
  },
  {
    key: 'continue',
    label: 'Continue writing',
    icon: 'pen',
    place: 'document',
    card: 'continue',
    mode: 'run',
    message: 'Continue writing from my cursor',
    editorsOnly: true,
  },
  {
    key: 'discussions',
    label: 'Summarise discussions',
    icon: 'comments',
    place: 'document',
    card: 'discussions',
    mode: 'run',
    message: 'Summarise the open comment threads',
    more: true,
  },
  {
    key: 'changes',
    label: 'What changed?',
    icon: 'history',
    place: 'document',
    card: 'changes',
    mode: 'run',
    message: 'What changed since the last saved version?',
    more: true,
  },

  // Text is selected.
  {
    key: 'shorter',
    label: 'Shorter',
    icon: 'shorter',
    place: 'selection',
    card: 'shorter',
    mode: 'run',
    message: 'Make the selection shorter',
    editorsOnly: true,
  },
  {
    key: 'clearer',
    label: 'Clearer',
    icon: 'clearer',
    place: 'selection',
    card: 'clearer',
    mode: 'run',
    message: 'Make the selection clearer',
    editorsOnly: true,
  },
  {
    key: 'fix_grammar',
    label: 'Fix grammar',
    icon: 'grammar',
    place: 'selection',
    card: 'fix_grammar',
    mode: 'run',
    message: 'Fix the grammar and spelling of the selection',
    editorsOnly: true,
  },
  {
    key: 'change_tone',
    label: 'Change tone',
    icon: 'tone',
    place: 'selection',
    card: 'change_tone',
    mode: 'tone',
    editorsOnly: true,
  },
  {
    key: 'explain',
    label: 'Explain this',
    icon: 'explain',
    place: 'selection',
    card: 'explain',
    mode: 'run',
    message: 'Explain the selection',
    more: true,
  },

  // No document open. Search and Create go to the agent, which looks things up as it needs.
  {
    key: 'search',
    label: 'Search the workspace',
    icon: 'search',
    place: 'none',
    card: null,
    mode: 'fill',
    placeholder: 'What are you looking for? e.g. the launch date',
    prefix: 'Find in the workspace: ',
  },
  {
    key: 'create_document',
    label: 'Create a document',
    icon: 'document',
    place: 'none',
    card: null,
    mode: 'fill',
    placeholder: 'What should the document be? e.g. a summary of both papers',
    prefix: 'Create a new document: ',
  },
  {
    key: 'write',
    label: 'Write for me',
    icon: 'pen',
    place: 'none',
    card: 'write',
    mode: 'fill',
    placeholder: 'What should I write? e.g. an intro for a project proposal',
  },
]

export const TONES: readonly { tone: Tone; label: string }[] = [
  { tone: 'formal', label: 'Formal' },
  { tone: 'casual', label: 'Casual' },
  { tone: 'friendly', label: 'Friendly' },
  { tone: 'confident', label: 'Confident' },
]

/** The cards for where you are: up to four in the grid, the rest under "More". */
export function cardsFor(place: CardPlace, canEdit: boolean): { grid: AssistantCard[]; more: AssistantCard[] } {
  const cards = CARDS.filter((card) => card.place === place && (canEdit || !card.editorsOnly))
  const main = cards.filter((card) => !card.more)
  const more = [...main.slice(4), ...cards.filter((card) => card.more)]
  // Nothing for the grid (a viewer with text selected): the "More" cards take its place.
  return main.length ? { grid: main.slice(0, 4), more } : { grid: more, more: [] }
}
