import type { CardId, Tone } from './types'

/**
 * The quick-action cards of the assistant panel, in one list: adding a card is one entry here
 * (plus its prompt in ai-service/app/graph/prompts.py when it is a new card id).
 */

/** Where a card is offered: what kind of document is open, text is selected in it, or nothing is open. */
export type CardPlace =
  | 'document'
  | 'prd'
  | 'blog'
  | 'paper'
  | 'resume'
  | 'selection'
  | 'roadmap'
  | 'none'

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
  | 'roadmap'
  | 'subtopic'

export interface AssistantCard {
  key: string
  label: string
  icon: CardIcon
  place: CardPlace | readonly CardPlace[]
  /** The card id sent with the request; null for an ordinary question. */
  card: CardId | null
  /**
   * run: sent straight away, with `message` as what you asked.
   * fill: puts the cursor in the input with `placeholder`; your text is sent with `card`.
   * tone: asks for a tone first, then runs.
   * import: asks for an old resume first, then sends its text.
   */
  mode: 'run' | 'fill' | 'tone' | 'import'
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
  // A PRD is open. Draft and Suggest go to the agent, which marks its text in the PRD to accept.
  {
    key: 'draft_prd',
    label: 'Draft this PRD',
    icon: 'pen',
    place: 'prd',
    card: null,
    mode: 'fill',
    placeholder: 'What are you building, and for whom? e.g. a food delivery app for students',
    prefix: 'Draft this PRD: ',
    editorsOnly: true,
  },
  {
    key: 'suggest_requirements',
    label: 'Suggest requirements',
    icon: 'checklist',
    place: 'prd',
    card: null,
    mode: 'run',
    message: 'Suggest requirements that are missing from this PRD',
    editorsOnly: true,
  },
  {
    key: 'find_gaps',
    label: 'Find gaps',
    icon: 'search',
    place: 'prd',
    card: 'find_gaps',
    mode: 'run',
    message: 'Find the gaps in this PRD',
  },

  // A blog post is open. All go to the agent: text is marked in the post to accept, and titles,
  // summary and tags come with a "Use" button.
  {
    key: 'draft_post',
    label: 'Draft this post',
    icon: 'pen',
    place: 'blog',
    card: null,
    mode: 'fill',
    placeholder: 'What is it about? e.g. a launch post from our Food delivery PRD',
    prefix: 'Draft this post: ',
    editorsOnly: true,
  },
  {
    key: 'suggest_titles',
    label: 'Suggest titles',
    icon: 'document',
    place: 'blog',
    card: null,
    mode: 'run',
    message: 'Suggest titles for this post',
    editorsOnly: true,
  },
  {
    key: 'improve_opening',
    label: 'Improve the opening',
    icon: 'clearer',
    place: 'blog',
    card: null,
    mode: 'run',
    message: 'Improve the opening of this post',
    editorsOnly: true,
  },
  {
    key: 'post_details',
    label: 'Summary and tags',
    icon: 'summary',
    place: 'blog',
    card: null,
    mode: 'run',
    message: 'Write the summary and tags for this post',
    editorsOnly: true,
  },

  // A research paper is open. Start and Draft go to the agent, which asks first and then marks its
  // text in the paper to accept; so do the three that improve it (claims, abstract, tone). Find
  // sources suggests searches to run. What's next, Review and Help only advise. Structure and Find
  // references give an outline and a list of sources to apply.
  {
    key: 'start_paper',
    label: 'Start this paper',
    icon: 'pen',
    place: 'paper',
    card: null,
    mode: 'run',
    message: 'Help me start this paper',
    editorsOnly: true,
  },
  {
    key: 'paper_next',
    label: "What's next?",
    icon: 'checklist',
    place: 'paper',
    card: 'paper_next',
    mode: 'run',
    message: "What's next in this paper?",
  },
  {
    key: 'draft_section',
    label: 'Draft a section',
    icon: 'pen',
    place: 'paper',
    card: null,
    mode: 'fill',
    placeholder: 'Which section? e.g. Method',
    prefix: 'Write this section with me: ',
    editorsOnly: true,
  },
  {
    key: 'find_sources',
    label: 'Find sources',
    icon: 'search',
    place: 'paper',
    card: null,
    mode: 'fill',
    placeholder: 'What should they show? e.g. sleep improves exam grades',
    prefix: 'Find sources for: ',
    editorsOnly: true,
  },
  {
    key: 'paper_review',
    label: 'Strict review',
    icon: 'explain',
    place: 'paper',
    card: 'paper_review',
    mode: 'run',
    message: 'Review this paper strictly',
  },
  {
    key: 'structure_paper',
    label: 'Structure this text',
    icon: 'document',
    place: 'paper',
    card: 'structure_paper',
    mode: 'run',
    message: 'Structure this text as a research paper',
    editorsOnly: true,
  },
  {
    key: 'check_claims',
    label: 'Check the claims',
    icon: 'grammar',
    place: 'paper',
    card: null,
    mode: 'run',
    message: 'Check the claims in this paper and fix the weak ones',
    editorsOnly: true,
  },
  {
    key: 'write_abstract',
    label: 'Write the abstract',
    icon: 'summary',
    place: 'paper',
    card: null,
    mode: 'run',
    message: 'Write the abstract of this paper',
    editorsOnly: true,
  },
  {
    key: 'academic_tone',
    label: 'Academic tone',
    icon: 'tone',
    place: 'paper',
    card: null,
    mode: 'run',
    message: 'Make the tone of this paper academic',
    editorsOnly: true,
  },
  {
    key: 'section_help',
    label: 'Help with a section',
    icon: 'question',
    place: 'paper',
    card: 'section_help',
    mode: 'fill',
    placeholder: 'Which section? e.g. Introduction',
    prefix: 'Help with this section: ',
  },
  {
    key: 'find_references',
    label: 'Find references',
    icon: 'search',
    place: 'paper',
    card: 'find_references',
    mode: 'run',
    message: 'Find the references typed in this paper',
    editorsOnly: true,
  },

  // A resume is open. Import sorts an old one into it. Write, Improve, Summary and Tailor go to the
  // agent, which asks for what it doesn't know. All of these mark their text in the resume to accept.
  // Compare and Review only advise.
  {
    key: 'import_resume',
    label: 'Import old resume',
    icon: 'document',
    place: 'resume',
    card: 'import_resume',
    mode: 'import',
    editorsOnly: true,
  },
  {
    key: 'write_entry',
    label: 'Write an entry',
    icon: 'pen',
    place: 'resume',
    card: null,
    mode: 'fill',
    placeholder: 'Which job, degree or project? e.g. backend engineer at Acme since 2022',
    prefix: 'Write this entry with me: ',
    editorsOnly: true,
  },
  {
    key: 'improve_bullets',
    label: 'Improve bullets',
    icon: 'clearer',
    place: 'resume',
    card: null,
    mode: 'run',
    message: 'Improve the weak bullets in this resume',
    editorsOnly: true,
  },
  {
    key: 'write_resume_summary',
    label: 'Write the summary',
    icon: 'summary',
    place: 'resume',
    card: null,
    mode: 'run',
    message: 'Write the summary of this resume',
    editorsOnly: true,
  },
  {
    key: 'job_match',
    label: 'Compare with a job',
    icon: 'search',
    place: 'resume',
    card: 'job_match',
    mode: 'fill',
    placeholder: 'Paste the job description',
    prefix: 'Compare this resume with this job: ',
  },
  {
    key: 'tailor_resume',
    label: 'Tailor to a job',
    icon: 'checklist',
    place: 'resume',
    card: null,
    mode: 'fill',
    placeholder: 'Paste the job description, or type “the one above”',
    prefix: 'Fit this resume to this job: ',
    editorsOnly: true,
  },
  {
    key: 'resume_review',
    label: 'Strict review',
    icon: 'explain',
    place: 'resume',
    card: 'resume_review',
    mode: 'run',
    message: 'Review this resume strictly, as a recruiter would',
  },

  // A document is open. Those a PRD, blog post, paper or resume needs too come after its own.
  {
    key: 'summarise',
    label: 'Summarise',
    icon: 'summary',
    place: ['document', 'prd', 'blog', 'paper'],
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
    place: ['document', 'prd', 'blog', 'paper', 'resume'],
    card: null,
    mode: 'fill',
    placeholder: 'Ask anything about this document…',
  },
  {
    // The agent proposes changes, marked in the text to accept or reject.
    key: 'edit',
    label: 'Edit this doc',
    icon: 'clearer',
    place: ['document', 'prd', 'blog', 'paper', 'resume'],
    card: null,
    mode: 'fill',
    placeholder: 'What should change? e.g. remove the duplicates',
    editorsOnly: true,
  },
  {
    key: 'continue',
    label: 'Continue writing',
    icon: 'pen',
    place: ['document', 'blog', 'paper'],
    card: 'continue',
    mode: 'run',
    message: 'Continue writing from my cursor',
    editorsOnly: true,
  },
  {
    key: 'discussions',
    label: 'Summarise discussions',
    icon: 'comments',
    place: ['document', 'prd', 'blog', 'paper', 'resume'],
    card: 'discussions',
    mode: 'run',
    message: 'Summarise the open comment threads',
    more: true,
  },
  {
    key: 'changes',
    label: 'What changed?',
    icon: 'history',
    place: ['document', 'prd', 'blog', 'paper', 'resume'],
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

  // A roadmap is open. Create and Expand go to the agent, which drafts topics to add.
  {
    key: 'create_roadmap',
    label: 'Create a roadmap',
    icon: 'roadmap',
    place: 'roadmap',
    card: null,
    mode: 'fill',
    placeholder: 'What should it lead to? e.g. learn DevOps in 3 months',
    prefix: 'Create a roadmap: ',
    editorsOnly: true,
  },
  {
    key: 'expand_topic',
    label: 'Expand a topic',
    icon: 'subtopic',
    place: 'roadmap',
    card: null,
    mode: 'fill',
    placeholder: 'Which topic? e.g. Docker',
    prefix: 'Expand this topic with subtopics: ',
    editorsOnly: true,
  },
  {
    key: 'next_steps',
    label: "What's next?",
    icon: 'checklist',
    place: 'roadmap',
    card: 'next_steps',
    mode: 'run',
    message: 'What should I work on next?',
  },
  {
    key: 'progress',
    label: 'Summarise progress',
    icon: 'summary',
    place: 'roadmap',
    card: 'progress',
    mode: 'run',
    message: 'Summarise the progress of this roadmap',
  },
  {
    key: 'ask_roadmap',
    label: 'Ask about it',
    icon: 'question',
    place: 'roadmap',
    card: null,
    mode: 'fill',
    placeholder: 'Ask anything about this roadmap…',
  },
  {
    key: 'changes_roadmap',
    label: 'What changed?',
    icon: 'history',
    place: 'roadmap',
    card: 'changes',
    mode: 'run',
    message: 'What changed since the last saved version?',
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

/** The cards for where you are: up to four in the grid (six for a paper or resume), the rest under "More". */
export function cardsFor(place: CardPlace, canEdit: boolean): { grid: AssistantCard[]; more: AssistantCard[] } {
  const cards = CARDS.filter(
    (card) => [card.place].flat().includes(place) && (canEdit || !card.editorsOnly),
  )
  const main = cards.filter((card) => !card.more)
  const size = place === 'paper' || place === 'resume' ? 6 : 4
  const more = [...main.slice(size), ...cards.filter((card) => card.more)]
  // Nothing for the grid (a viewer with text selected): the "More" cards take its place.
  return main.length ? { grid: main.slice(0, size), more } : { grid: more, more: [] }
}
