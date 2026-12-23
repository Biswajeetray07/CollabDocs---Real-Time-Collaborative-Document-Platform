import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { BoardPresence } from './board-presence'

const open: Awareness[] = []

afterEach(() => {
  for (const awareness of open.splice(0)) awareness.destroy()
  vi.useRealTimers()
})

function person(id: string, name: string) {
  const awareness = new Awareness(new Y.Doc())
  awareness.setLocalStateField('user', { id, name })
  open.push(awareness)
  return awareness
}

/** What the server does: passes one person's presence on to another. */
function send(from: Awareness, to: Awareness) {
  applyAwarenessUpdate(to, encodeAwarenessUpdate(from, [from.clientID]), 'server')
}

/** Ada and Bo with the same board open. */
function twoPeople() {
  const ada = person('user-a', 'Ada')
  const bo = person('user-b', 'Bo')
  const adaBoard = new BoardPresence(ada)
  const boBoard = new BoardPresence(bo)
  adaBoard.subscribe(() => {})
  send(bo, ada)
  return { ada, bo, adaBoard, boBoard }
}

describe('who does what on the board', () => {
  it('shows the pointer and selection of the others, not your own', () => {
    const { ada, bo, adaBoard, boBoard } = twoPeople()
    const onChange = vi.fn()
    boBoard.subscribe(onChange)

    adaBoard.point({ x: 10.4, y: -20.6 })
    adaBoard.select(['topic-1'])
    send(ada, bo)

    expect(onChange).toHaveBeenCalled()
    expect(boBoard.getTeammates()).toMatchObject([
      { name: 'Ada', pointer: { x: 10, y: -21 }, selected: ['topic-1'] },
    ])

    adaBoard.point(null)
    send(ada, bo)
    expect(boBoard.getTeammates()[0].pointer).toBeNull()
  })

  it('shows boxes on their way, until just after they are dropped', () => {
    vi.useFakeTimers()
    const { ada, bo, adaBoard, boBoard } = twoPeople()
    boBoard.subscribe(() => {})
    const nobodyMoves = boBoard.getMoving()

    adaBoard.move([{ id: 'topic-1', x: 5, y: 6 }])
    send(ada, bo)
    expect(boBoard.getMoving().get('topic-1')).toEqual({ x: 5, y: 6 })

    adaBoard.drop()
    send(ada, bo)
    expect(boBoard.getMoving().size).toBe(1)

    vi.advanceTimersByTime(500)
    send(ada, bo)
    expect(boBoard.getMoving()).toBe(nobodyMoves)
  })

  it('leaves out what it does not understand', () => {
    const { ada, bo, boBoard } = twoPeople()
    boBoard.subscribe(() => {})
    ada.setLocalStateField('pointer', { x: 'left', y: 3 })
    ada.setLocalStateField('selected', ['topic-1', 7, null])
    ada.setLocalStateField('moving', [null, 'topic-1', { id: 4, x: 1, y: 1 }])
    send(ada, bo)

    expect(boBoard.getTeammates()).toMatchObject([{ pointer: null, selected: ['topic-1'] }])
    expect(boBoard.getMoving().size).toBe(0)
  })
})
