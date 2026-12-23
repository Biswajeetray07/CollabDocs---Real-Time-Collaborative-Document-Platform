import { Fragment, useSyncExternalStore } from 'react'
import { useViewport, ViewportPortal } from '@xyflow/react'
import { cn } from '@/lib/cn'
import type { BoardPresence } from '../board-presence'
import type { Box } from '../layout'

interface BoardTeammatesProps {
  presence: BoardPresence
  /** Where everything on the board is, by id. */
  boxes: Map<string, Box>
}

/** The others on the board: their mouse pointers, and a frame around what they have selected. */
export function BoardTeammates({ presence, boxes }: BoardTeammatesProps) {
  const teammates = useSyncExternalStore(presence.subscribe, presence.getTeammates)
  const { zoom } = useViewport()
  // Pointers and names keep their size however far the board is zoomed.
  const unzoomed = { transform: `scale(${1 / zoom})` }

  return (
    <ViewportPortal>
      {teammates.map(({ clientId, name, color, pointer, selected }) => (
        <Fragment key={clientId}>
          {selected
            .flatMap((id) => {
              const box = boxes.get(id)
              return box ? [{ id, box }] : []
            })
            .map(({ id, box }, index) => (
              <div
                key={id}
                aria-hidden="true"
                className="pointer-events-none absolute z-2000 rounded-panel outline-2 outline-offset-6"
                style={{
                  left: box.x,
                  top: box.y,
                  width: box.width,
                  height: box.height,
                  outlineColor: color,
                }}
              >
                {index === 0 && (
                  <NameTag
                    name={name}
                    color={color}
                    className="absolute bottom-full left-0 mb-2 origin-bottom-left"
                    style={unzoomed}
                  />
                )}
              </div>
            ))}

          {pointer && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 z-2001 transition-transform duration-100 ease-linear motion-reduce:transition-none"
              style={{ transform: `translate(${pointer.x}px, ${pointer.y}px)` }}
            >
              <div className="origin-top-left" style={unzoomed}>
                <svg viewBox="0 0 16 16" className="size-4" style={{ color }}>
                  <path
                    d="M1 1l5 13 2.5-5.5L14 6Z"
                    fill="currentColor"
                    stroke="white"
                    strokeLinejoin="round"
                  />
                </svg>
                <NameTag name={name} color={color} className="ml-3" />
              </div>
            </div>
          )}
        </Fragment>
      ))}
    </ViewportPortal>
  )
}

function NameTag({
  name,
  color,
  className,
  style,
}: {
  name: string
  color: string
  className: string
  style?: { transform: string }
}) {
  return (
    <p
      className={cn(
        'w-max max-w-40 truncate rounded-chip px-1.5 py-0.5 text-micro font-semibold text-white',
        className,
      )}
      style={{ backgroundColor: color, ...style }}
    >
      {name}
    </p>
  )
}
