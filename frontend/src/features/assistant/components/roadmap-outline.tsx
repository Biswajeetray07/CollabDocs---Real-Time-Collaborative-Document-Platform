import { LinkIcon } from '@/components/icons'
import type { ProposedSubtopic, RoadmapProposal } from '@/features/roadmap/proposal'

/** The topics the assistant drafted, to check before adding them to the board. */
export function RoadmapOutline({ roadmap }: { roadmap: RoadmapProposal }) {
  const { underTopic, phases } = roadmap
  const topics = phases.flatMap((phase) => phase.topics)
  const count = topics.reduce((sum, topic) => sum + 1 + topic.subtopics.length, 0)
  const named = phases.filter((phase) => phase.title).length

  return (
    <section
      aria-label="Drafted roadmap"
      className="flex flex-col overflow-hidden rounded-card ring-1 ring-line ring-inset"
    >
      <p className="border-b border-line-soft bg-surface-soft px-3 py-2 text-caption font-medium text-ink-muted">
        {named > 0 && `${named} ${named === 1 ? 'phase' : 'phases'} · `}
        {count} {count === 1 ? 'topic' : 'topics'}
        {underTopic !== null && ` under “${underTopic}”`}
      </p>
      {/* Focusable, so the keyboard can scroll it. */}
      <div tabIndex={0} className="flex max-h-96 flex-col gap-4 overflow-y-auto p-3">
        {phases.map((phase, index) => (
          <div key={index} className="flex flex-col gap-2">
            {phase.title && (
              <h4 className="text-small font-semibold wrap-anywhere text-ink-strong">{phase.title}</h4>
            )}
            <ul className="flex flex-col gap-2.5">
              {phase.topics.map((topic, at) => (
                <li key={at} className="flex flex-col gap-1.5">
                  <OutlineTopic topic={topic} />
                  {topic.subtopics.length > 0 && (
                    <ul className="ml-1 flex flex-col gap-1.5 border-l-2 border-sky-line pl-3">
                      {topic.subtopics.map((subtopic, position) => (
                        <li key={position}>
                          <OutlineTopic topic={subtopic} />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

function OutlineTopic({ topic }: { topic: ProposedSubtopic }) {
  return (
    <div className="wrap-anywhere">
      <p className="text-small font-medium text-ink-strong">{topic.title}</p>
      {topic.description && <p className="text-caption text-ink-muted">{topic.description}</p>}
      {topic.links.map((link) => (
        <p key={link.url} className="flex items-center gap-1 text-caption text-sky-deep">
          <LinkIcon className="size-3 shrink-0" />
          {link.label}
        </p>
      ))}
    </div>
  )
}
