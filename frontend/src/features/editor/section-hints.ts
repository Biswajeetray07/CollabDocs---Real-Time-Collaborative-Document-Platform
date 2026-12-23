import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Extension } from '@tiptap/react'
import { ENTRY_NODE, type EntryHints } from '@/features/resume/entries'

/**
 * What to write in each section of a PRD, paper or resume, by its heading. New ones get these headings
 * from the server (backend/src/modules/documents/document-templates.ts), so change both together.
 */
export const PRD_HINTS = new Map([
  ['problem', 'Who has this problem, and how do you know?'],
  ['goals', 'What should be true when this is done?'],
  ['non-goals', 'What are you deliberately leaving out?'],
  ['users', 'Who is this for, and what are they trying to do?'],
  ['requirements', 'What must it do? Add requirements with the R1 button above.'],
  ['success metrics', 'Which numbers will show that it worked?'],
  ['milestones', 'What ships first, and when?'],
  ['open questions', 'What is still undecided, and who decides?'],
])

export const PAPER_HINTS = new Map([
  ['abstract', 'In one paragraph: the problem, what you did, what you found, why it matters.'],
  ['introduction', 'What is the problem, why does it matter, and what is new here?'],
  ['related work', 'What have others done, and what is still missing?'],
  ['method', 'What did you do? Enough detail for someone else to repeat it.'],
  ['results', 'What did you find? Numbers and tables first, opinions later.'],
  ['discussion', 'What do the results mean, and where are their limits?'],
  ['conclusion', 'What should readers remember, and what comes next?'],
  ['references', 'The sources you cite are listed here by themselves. Type @ in the text to cite.'],
])

export const RESUME_HINTS = new Map([
  ['summary', 'Two or three lines: what you do, for how long, and what you are good at.'],
  ['skills', 'One group per line, such as “Languages: Python, SQL”.'],
  ['certifications', 'Which one, from whom, and when?'],
  ['awards', 'What for, from whom, and when?'],
  ['languages', 'Each language, and how well you speak it.'],
])

/** What to write in the entries of a resume, by the heading they are under. */
const ENTRY_HINTS = new Map<string, EntryHints>([
  [
    'experience',
    { title: 'Job title', organisation: 'Company', place: 'City', dates: 'Jun 2022 – Present' },
  ],
  [
    'education',
    { title: 'Degree', organisation: 'School or university', place: 'City', dates: '2018 – 2022' },
  ],
  [
    'projects',
    { title: 'Project', organisation: 'Built with', place: 'Link, if any', dates: '2024' },
  ],
])
const OTHER_ENTRY_HINTS: EntryHints = {
  title: 'Title',
  organisation: 'Organisation',
  place: 'City',
  dates: 'Dates',
}
const BULLET_HINT = 'What did you do, and what came of it? A number helps.'

const REQUIREMENT_HINT = 'What must it do?'

/**
 * A grey hint in the empty paragraph right under a known heading, in empty requirements, and in
 * the entries of a resume. Drawn over the document, never part of it: it isn't saved, exported or sent to the assistant,
 * and goes once you type.
 */
export const sectionHints = (hintsByHeading: ReadonlyMap<string, string>) =>
  Extension.create({
    name: 'sectionHints',

    addProseMirrorPlugins() {
      const { editor } = this
      return [
        new Plugin({
          props: {
            decorations(state) {
              if (!editor.isEditable) return null
              const hints: Decoration[] = []
              const addHint = (paragraph: ProseMirrorNode, pos: number, hint: string) => {
                if (paragraph.childCount > 0) return
                hints.push(Decoration.node(pos, pos + paragraph.nodeSize, { 'data-hint': hint }))
              }
              // The heading right above, and the one of the whole section.
              let heading = ''
              let section = ''
              state.doc.forEach((node, offset, index) => {
                const hint = hintsByHeading.get(heading)
                if (hint && node.type.name === 'paragraph') addHint(node, offset, hint)
                if (node.type.name === ENTRY_NODE) {
                  const entryHints = ENTRY_HINTS.get(section) ?? OTHER_ENTRY_HINTS
                  // Read by its node view (resume-entry.ts), which has more than one place for them.
                  hints.push(Decoration.node(offset, offset + node.nodeSize, {}, { entryHints }))
                  const list = state.doc.maybeChild(index + 1)
                  const bullet = list?.type.name === 'bulletList' && list.firstChild?.firstChild
                  // Inside the list, then inside its first item.
                  if (bullet) addHint(bullet, offset + node.nodeSize + 2, BULLET_HINT)
                }
                if (node.type.name === 'requirementList') {
                  node.forEach((item, itemOffset) => {
                    // Inside the list, then inside the requirement.
                    const pos = offset + itemOffset + 2
                    if (item.firstChild) addHint(item.firstChild, pos, REQUIREMENT_HINT)
                  })
                }
                heading =
                  node.type.name === 'heading' ? node.textContent.trim().toLowerCase() : ''
                if (node.type.name === 'heading') section = heading
              })
              return DecorationSet.create(state.doc, hints)
            },
          },
        }),
      ]
    },
  })
