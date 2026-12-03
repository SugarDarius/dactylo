import { logOnceIf, warnIf } from './console'
import { EventSource } from './event-source'

/** Event emitted when the IME composition session opens or closes. */
export interface IMECompositionEvent {
  /** Whether the IME composition is currently active. */
  readonly isComposing: boolean
}

/** Callback to invoke top detect whether to commit the composition text. */
export type ShouldCommitCallback<T> = (
  text: string,
) => [true, T] | [false, null]

/** Callback to invoke after committing the composition text. */
export type AfterCommitCallback<T> = (payload: T) => void

/** Options for constructing an {@link IMECompositionManager} instance. */
export interface IMECompositionManagerOptions<T> {
  /** Whether to enable debug mode. */
  readonly debug?: boolean

  /** Callback to invoke to detect whether to commit the composition text. */
  readonly shouldCommit: ShouldCommitCallback<T>

  /** Callback to invoke after committing the composition text. */
  readonly afterCommit: AfterCommitCallback<T>
}

/**
 * Manages the IME (or mobile-keyboard) composition session.
 *
 * Purpose:
 *   While the user is composing, `insertCompositionText` keeps replacing the
 *   current candidate in the live DOM (`"´_"` → `"é"``).
 *   This manager stashes that full string and asks the pipeline to insert it only
 *   when the session ends, so the composed text lands as one history entry.
 *
 * Rationale:
 *   Composition is not a document fact.
 *   Committing every candidate would append instead of replace, split undo,
 *   and re-render the React text node — which kills the IME.
 *   `event.isComposing` also lies around `compositionend` (Safari follows with a duplicate `insertText`).
 *   The session flag, pending text, and last-flushed string cover those gaps.
 */
export class IMECompositionManager<T> extends EventSource<IMECompositionEvent> {
  /** Whether to enable debug mode. */
  readonly #debug: boolean

  /** Callback to invoke to detect whether to commit the composition text. */
  readonly #shouldCommit: ShouldCommitCallback<T>

  /** Callback to invoke after committing the composition text. */
  readonly #afterCommit: AfterCommitCallback<T>

  /**
   * Whether the IME composition is currently active.
   * Covers gaps between events, where `isComposing` is missing or already `false`.
   */
  #isComposing: boolean

  /** Latest `insertCompositionText` payload for the open IME session. */
  #pendingText: string | null

  /** Guards double-flush (`compositionend` + `insertFromComposition` + Safari `insertText`). */
  #didCommit: boolean

  /** Last flushed composition string: swallows Safari's follow-up `insertText`. */
  #lastFlushedText: string | null

  constructor(options: IMECompositionManagerOptions<T>) {
    super()

    this.#debug = options.debug ?? false
    this.#shouldCommit = options.shouldCommit
    this.#afterCommit = options.afterCommit

    this.#isComposing = false
    this.#pendingText = null
    this.#didCommit = false
    this.#lastFlushedText = null
  }

  get isComposing(): boolean {
    return this.#isComposing
  }

  get pendingText(): string | null {
    return this.#pendingText
  }

  get lastFlushedText(): string | null {
    return this.#lastFlushedText
  }

  /** Commits the composition text. */
  #commit(text: string): boolean {
    logOnceIf(this.#debug, `Committing composition text: ${text}`)

    const [shouldCommit, payload] = this.#shouldCommit(text)
    if (shouldCommit) {
      this.#lastFlushedText = text
      this.#afterCommit(payload)

      return true
    }

    warnIf(this.#debug, `Not committing composition text: ${text}`)

    return false
  }

  /**
   * Commits the latest stashed composition string as one history entry.
   * Idempotent for a session: `compositionend` and a trailing input event
   * can both arrive with the same payload.
   */
  flush(): boolean {
    if (this.#didCommit) {
      return true
    }
    const text = this.#pendingText

    this.#pendingText = null
    this.#didCommit = true

    if (!text || text.length === 0) {
      return false
    }

    return this.#commit(text)
  }

  /** Sets the IME composing state. */
  setComposing(isComposing: boolean): void {
    if (isComposing) {
      if (!this.#isComposing) {
        this.#pendingText = null
        this.#didCommit = false
        this.#lastFlushedText = null
      }

      this.#isComposing = true
      this.notify({ isComposing: true })

      return
    }

    /**
     * Flush while the flag is still `true` so {@link DOMManager} keeps skipping
     * paint/sync across the UI updates (re-renders) of the composed text.
     */
    this.flush()

    this.#isComposing = false
    this.notify({ isComposing: false })
  }

  /** Sets the pending text for the open IME session. */
  setPendingText(text: string | null): void {
    this.#pendingText = text
  }

  /** Sets the last flushed text. */
  setLastFlushedText(text: string | null): void {
    this.#lastFlushedText = text
  }
}
