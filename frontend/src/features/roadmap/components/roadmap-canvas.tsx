import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import {
  Background,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection as FlowConnection,
  type EdgeChangeset,
  type NodeChangeset,
  type OnConnectEnd,
} from '@xyflow/react'
import '@xyflow/react/base.css'
import { MainTopicIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { registerAssistantBoard } from '@/features/assistant/editor-bridge'
import { cn } from '@/lib/cn'
import { isModKey, isTypingTarget } from '@/lib/platform'
import { BoardContext } from '../board-context'
import type { BoardPresence, Point } from '../board-presence'
import { boardText } from '../board-text'
import {
  facingSides,
  isInSection,
  NOTE_SIZE,
  SECTION_SIZE,
  tidyUp,
  TOPIC_MIN_HEIGHT,
  TOPIC_WIDTH,
  type Box,
} from '../layout'
import {
  oppositeSide,
  progressOf,
  type Board,
  type Side,
  type Topic,
  type TopicKind,
} from '../model'
import { arrangeProposal, type RoadmapProposal } from '../proposal'
import type { RoadmapStore } from '../roadmap-store'
import { BoardTeammates } from './board-teammates'
import { BoardToolbar, ZoomButtons, type BoardTool } from './board-toolbar'
import { ConnectionEdge, type ConnectionEdgeType } from './connection-edge'
import { LabelNode, type LabelNodeType } from './label-node'
import { NoteNode, type NoteNodeType } from './note-node'
import { SectionNode, type SectionNodeType } from './section-node'
import { TopicDetails } from './topic-details'
import { TopicNode, type TopicNodeType } from './topic-node'

/** Everything on the board except the lines. */
type BoardNode = TopicNodeType | NoteNodeType | LabelNodeType | SectionNodeType

/** A section on its way: where it was picked up, and what was lying on it. */
interface CarriedSection {
  from: Point
  items: (Point & { id: string })[]
}

const nodeTypes = { topic: TopicNode, note: NoteNode, label: LabelNode, section: SectionNode }
const edgeTypes = { connection: ConnectionEdge }
const FIT_VIEW = { padding: '10%', maxZoom: 1 } as const
/** For an old version, which nobody else is looking at. */
const alone = { subscribe: () => () => {}, getMoving: () => null }

interface RoadmapCanvasProps {
  /** The live document, which the assistant reads and adds to. Not given for an old version. */
  documentId?: string
  board: Board
  /** null: read-only (a viewer, or an old version). */
  store: RoadmapStore | null
  /** What the others are doing on the board. Not given for an old version. */
  presence?: BoardPresence
  canUndo: boolean
  canRedo: boolean
  /** Esc with nothing left to close on the board. */
  onEscape: () => void
}

/** The board itself: boxes, lines, tools and the details panel. */
export function RoadmapCanvas(props: RoadmapCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  )
}

function Canvas({
  documentId,
  board,
  store,
  presence,
  canUndo,
  canRedo,
  onEscape,
}: RoadmapCanvasProps) {
  const flow = useReactFlow<BoardNode, ConnectionEdgeType>()
  const rootRef = useRef<HTMLDivElement>(null)
  const carriedRef = useRef(new Map<string, CarriedSection>())
  const [tool, setTool] = useState<BoardTool>('select')
  const [openId, setOpenId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)

  // The shared board is the truth. What only this screen knows (measured sizes, the selection,
  // a box on its way while you drag it) is kept here and laid over it.
  const [localNodes, setLocalNodes] = useState<BoardNode[]>([])
  const [localEdges, setLocalEdges] = useState<ConnectionEdgeType[]>([])
  const { subscribe, getMoving } = presence ?? alone
  const moving = useSyncExternalStore<ReadonlyMap<string, Point> | null>(subscribe, getMoving)
  const nodes = useMemo(
    () => withMoves(toNodes(board, localNodes), moving),
    [board, localNodes, moving],
  )
  const edges = useMemo(() => toEdges(board, localEdges), [board, localEdges])
  const boxes = useMemo(() => new Map(nodes.map((node) => [node.id, boxOf(node)])), [nodes])

  // Teammates see what you have selected, open or are typing in.
  const inUse = nodes
    .filter((node) => node.selected || node.id === openId || node.id === editingId)
    .map((node) => node.id)
    .join(' ')
  useEffect(() => {
    presence?.select(inUse ? inUse.split(' ') : [])
  }, [presence, inUse])

  const context = useMemo(
    () => ({
      store,
      editingId,
      stopEditing: (id: string) => setEditingId((current) => (current === id ? null : current)),
    }),
    [store, editingId],
  )
  const openTopic = board.topics.find((topic) => topic.id === openId)

  function handleNodesChange(changes: NodeChangeset<BoardNode>) {
    // Resizing a section also changes its position, but says nothing about dragging; what lies
    // on it stays put then, and the section itself shares its new size (SectionNode).
    const moves = changes
      .getByType('position')
      .flatMap(({ id, position, dragging }) =>
        position && dragging !== undefined ? [{ id, position, dragging }] : [],
      )
    const carried = new Map<string, Point>()
    for (const { id, position, dragging } of moves) {
      const section = carriedRef.current.get(id) ?? pickUpSection(id)
      if (!section) continue
      if (dragging) carriedRef.current.set(id, section)
      else carriedRef.current.delete(id)
      for (const item of section.items) {
        carried.set(item.id, {
          x: item.x + position.x - section.from.x,
          y: item.y + position.y - section.from.y,
        })
      }
    }
    // What is selected too is moved by the board itself.
    for (const { id } of moves) carried.delete(id)

    const dragging = moves.some((move) => move.dragging)
    setLocalNodes((current) =>
      changes.applyTo(toNodes(board, current)).map((node): BoardNode => {
        const position = carried.get(node.id)
        return position ? { ...node, position, dragging } : node
      }),
    )

    if (moves.length === 0) return
    const places = [
      ...moves.map(({ id, position }) => ({ id, ...position })),
      ...[...carried].map(([id, position]) => ({ id, ...position })),
    ]
    // Teammates see every step of a drag; saved is only where things are let go (or moved to
    // with the arrow keys).
    if (dragging) {
      presence?.move(places)
      return
    }
    presence?.drop()
    store?.place(places)
  }

  function pickUpSection(id: string): CarriedSection | undefined {
    const section = nodes.find((node) => node.id === id)
    if (section?.type !== 'section') return undefined
    const box = boxOf(section)
    return {
      from: section.position,
      items: nodes
        .filter((node) => node.id !== id && isInSection(box, boxOf(node), node.type === 'section'))
        .map((node) => ({ id: node.id, ...node.position })),
    }
  }

  function handleEdgesChange(changes: EdgeChangeset<ConnectionEdgeType>) {
    setLocalEdges((current) => changes.applyTo(toEdges(board, current)))
  }

  // ─── Adding things ─────────────────────────────────────────────────────────

  /** Adds what a tool makes, centred on a point of the screen and ready for typing. */
  function addAt(clientX: number, clientY: number, what: Exclude<BoardTool, 'select'>) {
    if (!store) return
    const { x, y } = flow.screenToFlowPosition({ x: clientX, y: clientY })
    switch (what) {
      case 'main':
      case 'sub': {
        const kind = what === 'main' ? 'MAIN' : 'SUB'
        const position = { x: x - TOPIC_WIDTH[kind] / 2, y: y - TOPIC_MIN_HEIGHT[kind] / 2 }
        startTyping(store.addTopic({ ...emptyTopic(kind), ...position }))
        break
      }
      case 'note': {
        const position = { x: x - NOTE_SIZE / 2, y: y - NOTE_SIZE / 2 }
        startTyping(store.add({ type: 'note', value: { text: '', color: 'AMBER', ...position } }))
        break
      }
      case 'text': {
        // Text starts where you click.
        const position = { x: x - 8, y: y - 16 }
        startTyping(store.add({ type: 'label', value: { text: '', size: 'NORMAL', ...position } }))
        break
      }
      case 'section': {
        const { width, height } = SECTION_SIZE
        const box = { x: x - width / 2, y: y - height / 2, width, height }
        startTyping(store.add({ type: 'section', value: { title: '', color: 'SKY', ...box } }))
        break
      }
    }
  }

  function startTyping(id: string) {
    setTool('select')
    setOpenId(null)
    setEditingId(id)
  }

  function addFirstTopic() {
    const area = rootRef.current?.getBoundingClientRect()
    if (area) addAt(area.x + area.width / 2, area.y + area.height / 3, 'main')
  }

  // ─── Drawing lines ─────────────────────────────────────────────────────────

  const canConnect = (source: string, target: string) =>
    source !== target &&
    !board.connections.some(
      (line) =>
        (line.source === source && line.target === target) ||
        (line.source === target && line.target === source),
    )

  function handleConnect({ source, target, sourceHandle, targetHandle }: FlowConnection) {
    if (!sourceHandle || !targetHandle) return
    store?.connect({
      source,
      target,
      sourceSide: sourceHandle as Side,
      targetSide: targetHandle as Side,
    })
  }

  /** A line let go away from a dot: on a box it connects to it, on an empty spot it adds one. */
  const handleConnectEnd: OnConnectEnd = (event, { isValid, fromNode, fromHandle }) => {
    if (!store || isValid || !fromNode || !fromHandle?.id) return
    const { clientX, clientY } = 'changedTouches' in event ? event.changedTouches[0] : event
    const below = document.elementFromPoint(clientX, clientY)
    if (!below || !rootRef.current?.contains(below) || !below.closest('.react-flow__pane')) return

    const source = fromNode.id
    const target = below.closest('.react-flow__node')?.getAttribute('data-id')
    const to = nodes.find((node) => node.id === target)
    // A section is only the ground the boxes stand on.
    if (to && to.type !== 'section') {
      const from = nodes.find((node) => node.id === source)
      // Lines join topics, not notes or texts.
      if (from && to.type === 'topic' && canConnect(source, to.id)) {
        store.connect({ source, target: to.id, ...facingSides(boxOf(from), boxOf(to)) })
      }
      return
    }

    // From the side of a box: a subtopic. From its top or bottom: another of the same kind.
    const side = fromHandle.id as Side
    const parent = board.topics.find((topic) => topic.id === source)
    const kind = side === 'left' || side === 'right' ? 'SUB' : (parent?.kind ?? 'MAIN')
    const [width, height] = [TOPIC_WIDTH[kind], TOPIC_MIN_HEIGHT[kind]]
    const point = flow.screenToFlowPosition({ x: clientX, y: clientY })
    const id = store.addTopic(
      {
        ...emptyTopic(kind),
        // The new box touches the end of the line with its facing side.
        x: side === 'right' ? point.x : side === 'left' ? point.x - width : point.x - width / 2,
        y: side === 'bottom' ? point.y : side === 'top' ? point.y - height : point.y - height / 2,
      },
      { source, sourceSide: side, targetSide: oppositeSide[side] },
    )
    startTyping(id)
  }

  // ─── Clicks and keys ───────────────────────────────────────────────────────

  function handlePaneClick(event: ReactMouseEvent) {
    if (store && tool !== 'select') {
      addAt(event.clientX, event.clientY, tool)
      return
    }
    setEditingId(null)
    setOpenId(null)
  }

  function handleNodeClick(event: ReactMouseEvent, node: BoardNode) {
    // With a key held, clicks select several things.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    if (store && tool !== 'select' && node.type === 'section') {
      addAt(event.clientX, event.clientY, tool)
      return
    }
    setTool('select')
    setOpenId(node.type === 'topic' ? node.id : null)
  }

  function tidy() {
    if (!store) return
    const { placements, sides } = tidyUp(board, boxes)
    store.arrange(placements, sides)
    // Once the boxes are drawn in their new places.
    requestAnimationFrame(() => void flow.fitView({ ...FIT_VIEW, duration: 300 }))
  }

  // ─── The assistant ─────────────────────────────────────────────────────────

  const readBoard = useEffectEvent(() => boardText(board))
  const addProposal = useEffectEvent((proposal: RoadmapProposal) => {
    if (!store) return false
    const added = arrangeProposal(proposal, board, boxes)
    if (!added) return false
    store.addPart(added)
    // Show what was added, once it is drawn.
    const fresh = [...added.topics, ...added.sections].map(({ id }) => ({ id }))
    requestAnimationFrame(() => void flow.fitView({ ...FIT_VIEW, nodes: fresh, duration: 300 }))
    return true
  })

  useEffect(() => {
    if (documentId === undefined) return
    return registerAssistantBoard({
      documentId,
      canEdit: store !== null,
      getText: () => readBoard(),
      add: (proposal) => addProposal(proposal),
    })
  }, [documentId, store])

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // Not while hidden behind an old version, or for keys meant for a dialog.
    if (event.defaultPrevented || rootRef.current?.getClientRects().length === 0) return
    if (event.target instanceof Element && event.target.closest('dialog')) return

    if (event.key === 'Escape') {
      if (tool !== 'select') setTool('select')
      else if (openTopic) setOpenId(null)
      else onEscape()
      return
    }
    if (!store || !isModKey(event) || event.altKey || isTypingTarget(event.target)) return
    const key = event.key.toLowerCase()
    if (key === 'z') {
      event.preventDefault()
      if (event.shiftKey) store.redo()
      else store.undo()
    } else if (key === 'y') {
      event.preventDefault()
      store.redo()
    }
  })

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return (
    <BoardContext value={context}>
      <div ref={rootRef} className="@container relative min-h-0 flex-1 overflow-hidden">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onDelete={(gone) =>
            store?.remove([...gone.nodes, ...gone.edges].map((item) => item.id))
          }
          onConnect={handleConnect}
          onConnectEnd={handleConnectEnd}
          isValidConnection={({ source, target }) => canConnect(source, target)}
          onPaneClick={handlePaneClick}
          onNodeClick={handleNodeClick}
          onNodeDoubleClick={(_, node) => {
            if (store) startTyping(node.id)
          }}
          onPointerMove={(event) =>
            presence?.point(flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }))
          }
          onPointerLeave={() => presence?.point(null)}
          nodesDraggable={store !== null}
          nodesConnectable={store !== null}
          edgesFocusable={store !== null}
          edgesReconnectable={false}
          deleteKeyCode={store ? ['Delete', 'Backspace'] : null}
          // Every side of a box can start or end a line.
          connectionMode={ConnectionMode.Loose}
          nodeDragThreshold={3}
          connectionDragThreshold={8}
          // Like FigJam: scrolling moves the board, Ctrl/⌘ + scrolling (or pinching) zooms.
          panOnScroll
          panOnScrollSpeed={1}
          zoomOnDoubleClick={false}
          minZoom={0.2}
          fitView
          fitViewOptions={FIT_VIEW}
          // The app is light only, whatever the system's theme is.
          forceColorMode="light"
          className={cn(
            '[--xy-connectionline-stroke-width:3] [--xy-connectionline-stroke:var(--color-sky)] [--xy-edge-stroke-selected:var(--color-sky)] [--xy-edge-stroke:var(--color-sky-line)]',
            tool !== 'select' &&
              '[&_.react-flow__node-section]:cursor-crosshair [&_.react-flow__pane]:before:cursor-crosshair',
          )}
        >
          <Background
            gap={20}
            size={1.5}
            color="var(--color-line-strong)"
            bgColor="var(--color-surface-soft)"
          />
          {presence && <BoardTeammates presence={presence} boxes={boxes} />}
          <ZoomButtons />
          {store && (
            <BoardToolbar
              tool={tool}
              onTool={setTool}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={() => store.undo()}
              onRedo={() => store.redo()}
              canTidy={board.topics.length > 1}
              onTidy={tidy}
            />
          )}
        </ReactFlow>

        {nodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 pb-16 text-center">
            <p className="font-display text-heading text-ink-strong">
              {store ? 'Start your roadmap' : 'This roadmap is empty'}
            </p>
            {store && (
              <>
                <p className="max-w-sm text-ui text-ink-muted">
                  Add the first topic, then pull a line from one of its dots to add the next.
                </p>
                <Button
                  className="pointer-events-auto"
                  icon={<MainTopicIcon className="size-4" />}
                  onClick={addFirstTopic}
                >
                  Add a topic
                </Button>
              </>
            )}
          </div>
        )}

        {openTopic && (
          <TopicDetails
            key={openTopic.id}
            topic={openTopic}
            store={store}
            onClose={() => setOpenId(null)}
          />
        )}
      </div>
    </BoardContext>
  )
}

const emptyTopic = (kind: TopicKind): Omit<Topic, 'id' | 'x' | 'y'> => ({
  title: '',
  description: '',
  status: 'TODO',
  kind,
  links: [],
})

/** Only sections have a set size; the rest is as large as its text makes it. */
function boxOf(node: BoardNode): Box {
  return {
    ...node.position,
    width: node.width ?? node.measured?.width ?? node.initialWidth ?? 0,
    height: node.height ?? node.measured?.height ?? node.initialHeight ?? 0,
  }
}

/** Shows what teammates are dragging where they have it now, except what is in your own hand. */
function withMoves(nodes: BoardNode[], moving: ReadonlyMap<string, Point> | null): BoardNode[] {
  if (!moving?.size) return nodes
  return nodes.map((node): BoardNode => {
    const position = moving.get(node.id)
    return position && !node.dragging ? { ...node, position } : node
  })
}

/** The board with this screen's own state; what didn't change stays the same object. */
function toNodes(board: Board, local: BoardNode[]): BoardNode[] {
  const known = new Map(local.map((node) => [node.id, node]))
  // A teammate's change doesn't pull a box out of your hand.
  const positionOf = (item: Point, node: BoardNode | undefined): Point =>
    node?.dragging ? node.position : { x: item.x, y: item.y }

  // The initial sizes show things (ready for typing) before they have been measured.
  const topics = board.topics.map((topic): TopicNodeType => {
    const node = known.get(topic.id)
    if (node?.type === 'topic' && node.data.topic === topic) return node
    return {
      initialWidth: TOPIC_WIDTH[topic.kind],
      initialHeight: TOPIC_MIN_HEIGHT[topic.kind],
      ...node,
      id: topic.id,
      type: 'topic',
      // Clicks on a box reach it even where boxes can't be dragged.
      className: 'nopan',
      ariaLabel: topic.title || 'Untitled topic',
      position: positionOf(topic, node),
      data: { topic },
    }
  })
  const notes = board.notes.map((note): NoteNodeType => {
    const node = known.get(note.id)
    if (node?.type === 'note' && node.data.note === note) return node
    return {
      initialWidth: NOTE_SIZE,
      initialHeight: NOTE_SIZE,
      ...node,
      id: note.id,
      type: 'note',
      ariaLabel: 'Sticky note',
      position: positionOf(note, node),
      data: { note },
    }
  })
  const labels = board.labels.map((label): LabelNodeType => {
    const node = known.get(label.id)
    if (node?.type === 'label' && node.data.label === label) return node
    return {
      initialWidth: 120,
      initialHeight: 36,
      ...node,
      id: label.id,
      type: 'label',
      ariaLabel: 'Text',
      position: positionOf(label, node),
      data: { label },
    }
  })

  // The largest first, so that a section inside another is drawn on top of it.
  const bySize = [...board.sections].sort((a, b) => b.width * b.height - a.width * a.height)
  const sections = bySize.map((section): SectionNodeType => {
    const node = known.get(section.id)
    const box = node && (node.dragging || node.resizing) ? boxOf(node) : section
    const inside = topics.filter((topic) => isInSection(box, boxOf(topic), false))
    const { done, total } = progressOf(inside.map((topic) => topic.data.topic))
    if (
      node?.type === 'section' &&
      node.data.section === section &&
      node.data.done === done &&
      node.data.total === total
    ) {
      return node
    }
    return {
      ...node,
      id: section.id,
      type: 'section',
      // Always behind the lines and boxes, also while selected (which would lift it).
      className: '-z-10!',
      ariaLabel: section.title || 'Untitled section',
      position: { x: box.x, y: box.y },
      width: box.width,
      height: box.height,
      data: { section, done, total },
    }
  })

  return [...sections, ...topics, ...labels, ...notes]
}

function toEdges(board: Board, local: ConnectionEdgeType[]): ConnectionEdgeType[] {
  const known = new Map(local.map((edge) => [edge.id, edge]))
  const subtopics = new Set(
    board.topics.filter((topic) => topic.kind === 'SUB').map((topic) => topic.id),
  )
  return board.connections.map((connection) => {
    const dashed = subtopics.has(connection.source) || subtopics.has(connection.target)
    const edge = known.get(connection.id)
    if (edge?.data?.connection === connection && edge.data.dashed === dashed) return edge
    return {
      ...edge,
      id: connection.id,
      type: 'connection',
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceSide,
      targetHandle: connection.targetSide,
      data: { connection, dashed },
    }
  })
}
