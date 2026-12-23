import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness'
import * as Y from 'yjs'
import { liveSocket, type AckResult } from '@/features/realtime/socket'
import { otherPeople, presenceColor, samePeople, type Person } from './presence'

/*
 * One open document, kept in step with the server over the shared live connection (backend
 * collaboration module, collab.socket.ts):
 *
 * - doc:join { documentId, stateVector? } → everything this copy is missing, plus the server's
 *   state vector; whatever the server is missing (edits made offline) is sent back at once.
 * - Local edits are gathered for a moment and sent as one doc:update; edits from others arrive
 *   as doc:update and are applied.
 * - After a dropped connection the document is joined again with this copy's state vector, so
 *   only the difference travels in each direction. Nothing typed is lost while offline.
 * - doc:access switches between editing and read-only, doc:closed ends the session (or, for
 *   RESET, starts over from the server's copy), doc:seed asks this client to build a document
 *   that so far exists only as stored JSON (a restored version, for example).
 * - Presence (who is here, carets, selections) travels as awareness:update next to the text.
 *   This client publishes only its own state; the server stamps it with the account's id and
 *   name, so only the colour is ours. Awareness renews it every 15 s (the server drops presence
 *   not renewed within 30 s).
 */

export interface SessionUser {
  id: string
  name: string
}

export type ClosedReason = 'DELETED' | 'ACCESS_REVOKED' | 'NOT_FOUND'

export type CollabPhase =
  | { kind: 'joining' }
  | { kind: 'ready' }
  /** This client must load the stored content into the editor (see markSeeded). */
  | { kind: 'seeding'; content: unknown }
  /** Another editor is building the live copy; show the stored content read-only meanwhile. */
  | { kind: 'awaiting-seed'; content: unknown }
  | { kind: 'closed'; reason: ClosedReason }
  | { kind: 'failed'; message: string }

/** What the status line shows. */
export type SyncStatus = 'connecting' | 'offline' | 'saving' | 'saved'

export interface CollabSnapshot {
  doc: Y.Doc
  /** Presence of everyone in the document, for the carets. Replaced together with `doc`. */
  awareness: Awareness
  /** Changes whenever `doc` is replaced (RESET): the editor is rebuilt for the new copy. */
  generation: number
  /** Everyone else here right now, for the avatars. */
  people: Person[]
  phase: CollabPhase
  canEdit: boolean
  status: SyncStatus
  /** Local changes the server has not confirmed yet (leaving now could lose them). */
  unsaved: boolean
}

export interface CollabCallbacks {
  /** Joined: the server recorded the visit ("Recently opened" changed). */
  onJoined: () => void
  /** The document is gone or no longer accessible. */
  onGone: () => void
  /** The server changed your permission on this document (editing ↔ read-only). */
  onAccessChanged: () => void
}

/** Edits within this window travel together. */
const SEND_DELAY_MS = 40
const ACK_TIMEOUT_MS = 15_000
/** The server refuses single updates above 512 KB. */
const MAX_UPDATE_BYTES = 512 * 1024
/** An update that changes nothing still has two bytes (no structs, no deletions). */
const EMPTY_UPDATE_BYTES = 2
const RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000]
/** Caret moves are sent at most this often. */
const PRESENCE_DELAY_MS = 100

/** Marks updates that came from the server, so they are not sent back. */
const REMOTE = Symbol('collab-remote')

interface JoinData {
  canEdit: boolean
  update: unknown
  stateVector: unknown
  awareness: unknown
  seed?: unknown
  awaitingSeed?: boolean
  content?: unknown
}

type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'NOT_JOINED'
  | 'FORBIDDEN'
  | 'LIMIT_EXCEEDED'
  | 'SEED_PENDING'
  | 'DOCUMENT_TOO_LARGE'
  | 'INVALID_UPDATE'
  | 'UNAVAILABLE'
  | 'INTERNAL_ERROR'

/** Socket.IO delivers binary as ArrayBuffer (or a typed array); Yjs wants Uint8Array. */
function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  return null
}

function forThisDocument(payload: unknown, documentId: string): payload is Record<string, unknown> {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { documentId?: unknown }).documentId === documentId
  )
}

export class CollabSession {
  readonly documentId: string
  /** You: your name is shown to yourself only until the server stamps the real one. */
  readonly user: SessionUser
  /** Your caret colour, the same on every screen. */
  readonly color: string
  private doc!: Y.Doc
  private awareness!: Awareness
  private people: Person[] = []
  private generation = 0
  private phase: CollabPhase = { kind: 'joining' }
  private canEdit = false

  private active = false
  private callbacks: CollabCallbacks | null = null
  /** Joined on the server right now (false while disconnected). */
  private joined = false
  private joining = false
  /** Only the answer to the latest join counts. */
  private joinAttempt = 0
  /** This copy has been joined before: later joins send its state vector. */
  private joinedOnce = false

  private queued: Uint8Array[] = []
  private inFlight = 0
  /** Something may not have reached the server; the next join sends the difference. */
  private needsResync = false

  private sendTimer: ReturnType<typeof setTimeout> | undefined
  private presenceTimer: ReturnType<typeof setTimeout> | undefined
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private disposeTimer: ReturnType<typeof setTimeout> | undefined
  private retries = 0

  private listeners = new Set<() => void>()
  private snapshot: CollabSnapshot

  constructor(documentId: string, user: SessionUser) {
    this.documentId = documentId
    this.user = user
    this.color = presenceColor(user.id)
    this.createDoc()
    this.snapshot = this.buildSnapshot()
  }

  // ─── React binding (useSyncExternalStore) ────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): CollabSnapshot => this.snapshot

  // ─── Lifecycle ───────────────────────────────────────────────────────────

  /** Opens the document; returns a function that closes it. Safe to call again after closing. */
  start(callbacks: CollabCallbacks): () => void {
    clearTimeout(this.disposeTimer)
    this.active = true
    this.callbacks = callbacks
    liveSocket.on('connect', this.onConnect)
    liveSocket.on('disconnect', this.onDisconnect)
    liveSocket.on('doc:update', this.onRemoteUpdate)
    liveSocket.on('doc:access', this.onAccess)
    liveSocket.on('doc:closed', this.onClosed)
    liveSocket.on('doc:seed', this.onSeed)
    liveSocket.on('awareness:update', this.onRemotePresence)
    this.join()
    return () => this.stop()
  }

  private stop() {
    // Hand over what is still waiting, then leave (events on one connection stay in order).
    this.flush()
    if (this.joined && liveSocket.connected) {
      liveSocket.emit('doc:leave', { documentId: this.documentId })
    }
    this.active = false
    this.callbacks = null
    this.joined = false
    this.joining = false
    this.joinAttempt += 1
    clearTimeout(this.sendTimer)
    clearTimeout(this.presenceTimer)
    clearTimeout(this.retryTimer)
    this.sendTimer = undefined
    this.presenceTimer = undefined
    this.retryTimer = undefined
    liveSocket.off('connect', this.onConnect)
    liveSocket.off('disconnect', this.onDisconnect)
    liveSocket.off('doc:update', this.onRemoteUpdate)
    liveSocket.off('doc:access', this.onAccess)
    liveSocket.off('doc:closed', this.onClosed)
    liveSocket.off('doc:seed', this.onSeed)
    liveSocket.off('awareness:update', this.onRemotePresence)
    // The server drops this connection's presence on leave; forget everyone else's here.
    this.forgetOthers()
    // Stop presence renewal unless it is opened again right away (React remounts once in
    // development). The document itself is simply garbage-collected with the editor.
    this.disposeTimer = setTimeout(() => this.awareness.destroy(), 0)
  }

  /** The editor loaded the seed content; its update is on the way to the server. */
  markSeeded() {
    if (this.phase.kind === 'seeding') this.setPhase({ kind: 'ready' })
  }

  // ─── Joining ─────────────────────────────────────────────────────────────

  private join() {
    if (!this.active || this.joining || this.joined || !liveSocket.connected) {
      this.publish()
      return
    }
    if (this.phase.kind === 'closed' || this.phase.kind === 'failed') return

    this.joining = true
    const attempt = ++this.joinAttempt
    const payload = this.joinedOnce
      ? { documentId: this.documentId, stateVector: Y.encodeStateVector(this.doc) }
      : { documentId: this.documentId }

    liveSocket
      .timeout(ACK_TIMEOUT_MS)
      .emitWithAck('doc:join', payload)
      .then(
        (result: AckResult<JoinData>) => {
          // Closed, restarted or reset meanwhile: a newer join (if any) takes over.
          if (attempt !== this.joinAttempt || !this.active) return
          this.joining = false
          if (result.success) this.joinSucceeded(result.data)
          else this.joinFailed(result.error.code as ErrorCode)
        },
        () => {
          if (attempt !== this.joinAttempt || !this.active) return
          // No answer in time: try again (a reconnect also triggers a join).
          this.joining = false
          this.retryLater()
        },
      )
  }

  private joinSucceeded(data: JoinData) {
    if (!data.canEdit && (this.needsResync || this.queued.length > 0)) {
      // Made read-only while offline: what was typed since is refused, so take the server's copy.
      this.canEdit = false
      this.reset()
      return
    }

    const update = toBytes(data.update)
    if (update) Y.applyUpdate(this.doc, update, REMOTE)

    this.joined = true
    this.joinedOnce = true
    this.retries = 0
    this.canEdit = data.canEdit

    if (data.seed !== undefined) {
      this.phase = { kind: 'seeding', content: data.seed }
    } else if (data.awaitingSeed) {
      this.phase = { kind: 'awaiting-seed', content: data.content }
    } else {
      this.phase = { kind: 'ready' }
    }

    // Everything queued is part of the difference below.
    this.queued = []
    this.needsResync = false
    const serverState = toBytes(data.stateVector)
    if (this.canEdit && serverState && this.phase.kind !== 'awaiting-seed') {
      const missing = Y.encodeStateAsUpdate(this.doc, serverState)
      if (missing.byteLength > EMPTY_UPDATE_BYTES) this.send(missing)
    }

    // Everyone already here appears at once; then announce yourself (the server forgot this
    // connection's presence if it reconnected).
    const presence = toBytes(data.awareness)
    if (presence) applyAwarenessUpdate(this.awareness, presence, REMOTE)
    this.sendPresence()

    this.publish()
    this.callbacks?.onJoined()
  }

  private joinFailed(code: ErrorCode) {
    switch (code) {
      case 'NOT_FOUND':
        this.close('NOT_FOUND')
        return
      case 'LIMIT_EXCEEDED':
        this.fail('Too many documents are open in this tab. Close some of them and reload.')
        return
      case 'VALIDATION_ERROR':
        // The server could not read this copy's state vector: start over from its copy.
        this.reset()
        return
      default:
        // UNAVAILABLE (server restarting), INTERNAL_ERROR, UNAUTHORIZED (token being renewed)
        this.retryLater()
    }
  }

  private retryLater() {
    clearTimeout(this.retryTimer)
    if (!this.active) return
    const delay = RETRY_DELAYS_MS[Math.min(this.retries, RETRY_DELAYS_MS.length - 1)]
    this.retries += 1
    this.retryTimer = setTimeout(() => this.join(), delay)
    this.publish()
  }

  // ─── Local edits ─────────────────────────────────────────────────────────

  /** A fresh local copy and its presence (at start, and after RESET). */
  private createDoc() {
    const doc = new Y.Doc()
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      // Read-only: the editor cannot change the document, and the server would refuse it anyway.
      if (origin === REMOTE || doc !== this.doc || !this.canEdit) return
      this.queued.push(update)
      this.sendTimer ??= setTimeout(() => this.flush(), SEND_DELAY_MS)
      this.publish()
    })

    // Same client id as the document, so the caret plugin knows which caret is yours.
    const awareness = new Awareness(doc)
    awareness.setLocalStateField('user', { name: this.user.name, color: this.color })
    awareness.on(
      'update',
      (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        if (origin === REMOTE || awareness !== this.awareness) return
        const own = awareness.clientID
        if ([...changes.added, ...changes.updated, ...changes.removed].includes(own)) {
          this.presenceTimer ??= setTimeout(() => this.sendPresence(), PRESENCE_DELAY_MS)
        }
      },
    )
    // 'change' fires only when someone's state really changed (not for the 15 s renewals).
    awareness.on('change', () => {
      if (awareness !== this.awareness) return
      const people = otherPeople(awareness, this.user.id)
      if (samePeople(people, this.people)) return
      this.people = people
      this.publish()
    })

    this.doc = doc
    this.awareness = awareness
  }

  // ─── Presence ────────────────────────────────────────────────────────────

  private sendPresence() {
    clearTimeout(this.presenceTimer)
    this.presenceTimer = undefined
    // Not joined: the next join announces it.
    if (!this.joined || !liveSocket.connected) return
    const update = encodeAwarenessUpdate(this.awareness, [this.awareness.clientID])
    // No answer needed: a refused update only means the caret is briefly not shown.
    liveSocket.emit('awareness:update', { documentId: this.documentId, update })
  }

  private onRemotePresence = (payload: unknown) => {
    if (!forThisDocument(payload, this.documentId) || !this.joined) return
    const update = toBytes(payload.update)
    if (update) applyAwarenessUpdate(this.awareness, update, REMOTE)
  }

  /** Removes everyone else's carets and avatars (they come back with the next join). */
  private forgetOthers() {
    const others = [...this.awareness.getStates().keys()].filter(
      (clientId) => clientId !== this.awareness.clientID,
    )
    if (others.length > 0) removeAwarenessStates(this.awareness, others, REMOTE)
  }

  private flush() {
    clearTimeout(this.sendTimer)
    this.sendTimer = undefined
    if (this.queued.length === 0) return
    // Not joined: the edits stay in the document, and the next join sends the difference.
    if (!this.joined || !liveSocket.connected || this.phase.kind === 'awaiting-seed') {
      this.needsResync = true
      this.queued = []
      this.publish()
      return
    }

    const merged = this.queued.length === 1 ? this.queued[0] : Y.mergeUpdates(this.queued)
    const updates = merged.byteLength <= MAX_UPDATE_BYTES ? [merged] : this.queued
    this.queued = []
    for (const update of updates) this.send(update)
  }

  private send(update: Uint8Array) {
    if (update.byteLength > MAX_UPDATE_BYTES) {
      this.fail('That change is too large to save. Reload the page to continue from the saved copy.')
      return
    }
    const doc = this.doc
    this.inFlight += 1
    this.publish()

    liveSocket
      .timeout(ACK_TIMEOUT_MS)
      .emitWithAck('doc:update', { documentId: this.documentId, update })
      .then(
        (result: AckResult<{ documentId: string }>) => {
          this.inFlight -= 1
          if (doc !== this.doc) return
          if (!result.success) this.updateRefused(result.error.code as ErrorCode)
          this.publish()
        },
        () => {
          // No answer (connection dropped): the next join sends whatever is missing.
          this.inFlight -= 1
          if (doc !== this.doc) return
          this.needsResync = true
          this.publish()
        },
      )
  }

  private updateRefused(code: ErrorCode) {
    switch (code) {
      case 'FORBIDDEN':
        // No longer allowed to edit: drop the refused edits by taking the server's copy.
        this.canEdit = false
        this.reset()
        return
      case 'DOCUMENT_TOO_LARGE':
        this.fail('This document has reached its maximum size. Recent changes were not saved.')
        return
      case 'INVALID_UPDATE':
        // The server also sends doc:closed RESET, which starts over.
        return
      default:
        // NOT_JOINED, SEED_PENDING, UNAVAILABLE, INTERNAL_ERROR: join again, which sends the
        // difference once the server can take it.
        this.needsResync = true
        this.joined = false
        this.retryLater()
    }
  }

  // ─── Server events ───────────────────────────────────────────────────────

  private onConnect = () => {
    this.retries = 0
    this.join()
  }

  private onDisconnect = () => {
    this.joined = false
    this.joining = false
    this.joinAttempt += 1
    if (this.inFlight > 0 || this.queued.length > 0) this.needsResync = true
    // Offline, nobody's presence can be trusted to be current.
    this.forgetOthers()
    this.publish()
  }

  private onRemoteUpdate = (payload: unknown) => {
    if (!forThisDocument(payload, this.documentId) || !this.joined) return
    const update = toBytes(payload.update)
    if (!update) return
    Y.applyUpdate(this.doc, update, REMOTE)
    // The first change after joining a document being built means it is ready.
    if (this.phase.kind === 'awaiting-seed') this.setPhase({ kind: 'ready' })
  }

  private onAccess = (payload: unknown) => {
    if (!forThisDocument(payload, this.documentId) || typeof payload.canEdit !== 'boolean') return
    this.canEdit = payload.canEdit
    this.publish()
    this.callbacks?.onAccessChanged()
  }

  private onClosed = (payload: unknown) => {
    if (!forThisDocument(payload, this.documentId)) return
    const reason = payload.reason
    if (reason === 'RESET') this.reset()
    else this.close(reason === 'DELETED' ? 'DELETED' : 'ACCESS_REVOKED')
  }

  private onSeed = (payload: unknown) => {
    if (!forThisDocument(payload, this.documentId)) return
    this.setPhase({ kind: 'seeding', content: payload.content })
  }

  // ─── State changes ───────────────────────────────────────────────────────

  /** Discards this copy and joins again from the server's (version restored, bad update...). */
  private reset() {
    const previous = this.awareness
    this.createDoc()
    // Stops its renewal timer; its events are ignored from now on.
    previous.destroy()
    this.people = []
    this.generation += 1
    this.joined = false
    this.joining = false
    this.joinedOnce = false
    this.queued = []
    this.needsResync = false
    clearTimeout(this.sendTimer)
    clearTimeout(this.presenceTimer)
    this.sendTimer = undefined
    this.presenceTimer = undefined
    this.phase = { kind: 'joining' }
    this.join()
    this.publish()
  }

  private close(reason: ClosedReason) {
    this.joined = false
    this.queued = []
    this.needsResync = false
    this.forgetOthers()
    this.setPhase({ kind: 'closed', reason })
    this.callbacks?.onGone()
  }

  private fail(message: string) {
    this.setPhase({ kind: 'failed', message })
  }

  private setPhase(phase: CollabPhase) {
    this.phase = phase
    this.publish()
  }

  private buildSnapshot(): CollabSnapshot {
    const unsaved = this.queued.length > 0 || this.inFlight > 0 || this.needsResync
    let status: SyncStatus
    if (!this.joinedOnce) status = 'connecting'
    else if (!this.joined) status = 'offline'
    else status = unsaved ? 'saving' : 'saved'

    return {
      doc: this.doc,
      awareness: this.awareness,
      generation: this.generation,
      people: this.people,
      phase: this.phase,
      canEdit: this.canEdit,
      status,
      unsaved,
    }
  }

  /** Publishes a new snapshot only when something visible changed. */
  private publish() {
    const next = this.buildSnapshot()
    const previous = this.snapshot
    if (
      next.doc === previous.doc &&
      next.awareness === previous.awareness &&
      next.generation === previous.generation &&
      next.people === previous.people &&
      next.phase === previous.phase &&
      next.canEdit === previous.canEdit &&
      next.status === previous.status &&
      next.unsaved === previous.unsaved
    ) {
      return
    }
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}
