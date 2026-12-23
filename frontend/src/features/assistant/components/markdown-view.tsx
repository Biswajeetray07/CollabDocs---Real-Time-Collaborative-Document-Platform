import { useMemo } from 'react'
import { Link } from 'react-router'
import { MathView } from '@/features/paper/components/math-view'
import { parseMarkdown, type Inline } from '../markdown'

/** An assistant answer, drawn from its Markdown (never as raw HTML). */
export function MarkdownView({ source }: { source: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source])

  return (
    <div className="flex flex-col gap-2 text-small wrap-break-word text-ink">
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading':
            return (
              <p key={index} className="mt-1 font-semibold text-ink-strong">
                <Inlines inlines={block.inlines} />
              </p>
            )
          case 'paragraph':
            return (
              <p key={index}>
                <Inlines inlines={block.inlines} />
              </p>
            )
          case 'quote':
            return (
              <blockquote key={index} className="border-l-2 border-line pl-3 text-ink-muted">
                <Inlines inlines={block.inlines} />
              </blockquote>
            )
          case 'code':
            return (
              <pre
                key={index}
                className="overflow-x-auto rounded-field bg-surface-soft p-3 font-mono text-caption"
              >
                <code>{block.text}</code>
              </pre>
            )
          case 'math':
            return <MathView key={index} latex={block.latex} isBlock />
          case 'rule':
            return <hr key={index} className="border-line" />
          case 'table':
            return (
              <div key={index} className="overflow-x-auto rounded-field border border-line">
                <table className="w-full border-collapse text-left text-caption">
                  <thead className="bg-surface-soft">
                    <tr>
                      {block.header.map((cell, cellIndex) => (
                        <th key={cellIndex} className="px-2 py-1.5 font-semibold text-ink-strong">
                          <Inlines inlines={cell} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex} className="border-t border-line-soft align-top">
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} className="px-2 py-1.5">
                            <Inlines inlines={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul'
            return (
              <ListTag
                key={index}
                className={`flex flex-col gap-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className={item.checked === null ? undefined : 'list-none -ml-5'}>
                    {item.checked !== null && (
                      <span aria-label={item.checked ? 'Done' : 'Not done'} className="mr-1.5">
                        {item.checked ? '☑' : '☐'}
                      </span>
                    )}
                    <Inlines inlines={item.inlines} />
                  </li>
                ))}
              </ListTag>
            )
          }
        }
      })}
    </div>
  )
}

/** Dark text with a teal line under it, like every link in the app. */
const linkStyles =
  'font-medium text-ink-strong underline decoration-sky decoration-[1.5px] underline-offset-2 hover:decoration-sky-deep'

function Inlines({ inlines }: { inlines: Inline[] }) {
  return inlines.map((inline, index) => {
    switch (inline.kind) {
      case 'bold':
        return (
          <strong key={index} className="font-semibold text-ink-strong">
            {inline.text}
          </strong>
        )
      case 'italic':
        return <em key={index}>{inline.text}</em>
      case 'code':
        return (
          <code key={index} className="rounded bg-surface-soft px-1 font-mono text-caption">
            {inline.text}
          </code>
        )
      case 'math':
        return <MathView key={index} latex={inline.text} isBlock={false} />
      case 'link':
        return inline.href.startsWith('/') ? (
          <Link key={index} to={inline.href} className={linkStyles}>
            {inline.text}
          </Link>
        ) : (
          <a
            key={index}
            href={inline.href}
            target="_blank"
            rel="noreferrer noopener"
            className={linkStyles}
          >
            {inline.text}
          </a>
        )
      default:
        return <span key={index}>{inline.text}</span>
    }
  })
}
