import { ChevronDownIcon } from '@/components/icons'

/** Each answer is how the app behaves today. */
const questions = [
  {
    question: 'Is my work saved automatically?',
    answer:
      'Yes. Every change is saved as you type, and the page shows "Saved" when it is. You can also save a version by name and go back to it later.',
  },
  {
    question: 'Can two people edit the same document at once?',
    answer:
      "Yes, in every kind of document. You see each other's cursors and selections, and on a roadmap you see each other's pointers and the boxes being dragged.",
  },
  {
    question: 'What happens if I lose my connection?',
    answer:
      'You can keep writing. The page says it is offline, and your changes are sent when you are connected again.',
  },
  {
    question: 'Who can see my documents?',
    answer:
      'Only the members of your workspace, each with the role you gave them. A blog post becomes public only when an owner or admin publishes it, and it can be unpublished.',
  },
  {
    question: 'What does the assistant read?',
    answer:
      'The document you have open, unless you switch that off in its panel. The contact details on a resume are never sent to it. What you send is processed by the AI services of Groq or NVIDIA, and its answers can be wrong.',
  },
  {
    question: 'How do I bring my team in?',
    answer:
      'An owner or admin invites people by email and chooses their role. They join from the link in the email.',
  },
  {
    question: 'Can I get my documents out?',
    answer:
      'Yes: as a PDF or a Word file, a research paper also for LaTeX, and a blog post as Markdown or HTML.',
  },
  {
    question: 'Does it work on a phone?',
    answer:
      'Yes. The navigation becomes a drawer and the side panels slide over the page. Long documents are still easier on a larger screen.',
  },
]

/** Questions people ask first. Each opens in place; the keyboard works as for any disclosure. */
export function Faq() {
  return (
    <div className="flex flex-col border-b border-line">
      {questions.map(({ question, answer }) => (
        <details key={question} className="group border-t border-line">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-field py-4 text-body-lg font-semibold text-ink-strong [&::-webkit-details-marker]:hidden">
            {question}
            <ChevronDownIcon className="size-5 shrink-0 text-ink-muted transition-transform duration-200 group-open:rotate-180" />
          </summary>
          <p className="max-w-2xl pb-5 text-body text-ink-muted">{answer}</p>
        </details>
      ))}
    </div>
  )
}
