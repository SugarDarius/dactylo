/** The default debounce time in milliseconds. */
export const DEFAULT_DEBOUNCE_MS = 0

/** Options for construction a {@link Debouncer} instance. */
export interface DebouncerOptions<S, V> {
  /** Debounce time in milliseconds. */
  readonly debounceMs?: number
  /** Returns the current snapshot. */
  readonly getSnapshot: () => S

  /** Emits the debounced value. */
  readonly emit: (value: V) => void

  /** Returns the value to debounce. */
  readonly getValue: () => V

  /** Compares two snapshots. */
  readonly isEqual?: (a: S, b: S) => boolean
}

/**
 * A debouncer that emits a debounced value after being notified of a change.
 * When a change is notified, the debounce will:
 *  - Get a new snapshot of the change.
 *  - Compare it with the last snapshot.
 *  - Debounce and emit the value we want if the snapshots are different
 * If no debounce time is specified, the value is emitted immediately.
 *
 * Snapshot `S` is the cheap equality signal. Value `V` is read only when
 * emitting, so a burst of `notify()` calls still produces the latest `V`.
 *
 * ```md
 * notify()
 *    │
 *    ▼
 * getSnapshot() → S
 *    │
 *    ├─ isEqual(S, lastSnapshot) ── yes ──► return        (no timer, no emit)
 *    │
 *    no (changed)
 *    ▼
 * remember S as lastSnapshot
 *    │
 *    ├─ debounceMs <= 0 ──► getValue() → V ──► emit(V)    (sync)
 *    │
 *    └─ debounceMs > 0  ──► reset timer
 *                              │
 *                              │   later notify(), S' ≠ last  → reset timer again
 *                              │   later notify(), S' = last  → skip
 *                              ▼
 *                         quiet for debounceMs
 *                              │
 *                              ▼
 *                         getValue() → V ──► emit(V)      (latest V, not the first)
 *
 * flush(): if a timer is pending, clear it and emit(getValue()) now.
 *
 * t=0     notify (S₁)     timer starts
 * t=40    notify (S₂)     timer resets
 * t=80    notify (S₂)     skip (same snapshot)
 * t=340   quiet 300ms     emit(V of S₂)
 * ```
 */
export class Debouncer<S, V> {
  /** Debounce time in milliseconds. */
  readonly #debounceMs: number

  /** Returns the current snapshot  */
  readonly #getSnapshot: () => S

  /** Emits the debounced value. */
  readonly #emit: (value: V) => void

  /** Returns the value to debounce. */
  readonly #getValue: () => V

  /** Compares two snapshots. */
  readonly #isEqual: (a: S, b: S) => boolean

  /** Timer for debouncing. */
  #timer: ReturnType<typeof setTimeout> | null

  /** Last snapshot. */
  #lastSnapshot: S | null = null

  /** Whether a snapshot has been set. */
  #hasSnapshot = false

  constructor(options: DebouncerOptions<S, V>) {
    this.#debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
    this.#getSnapshot = options.getSnapshot

    this.#emit = options.emit
    this.#getValue = options.getValue

    this.#isEqual = options.isEqual ?? Object.is

    this.#timer = null
  }

  /** Notifies the debouncer of a change.  */
  notify(): void {
    const snapshot = this.#getSnapshot()
    if (
      this.#hasSnapshot &&
      this.#lastSnapshot !== null &&
      this.#isEqual(snapshot, this.#lastSnapshot)
    ) {
      return
    }

    this.#hasSnapshot = true
    this.#lastSnapshot = snapshot

    if (this.#debounceMs <= 0) {
      const value = this.#getValue()
      this.#emit(value)
      return
    }

    if (this.#timer !== null) {
      clearTimeout(this.#timer)
    }

    this.#timer = setTimeout(() => {
      this.#timer = null

      const value = this.#getValue()
      this.#emit(value)
    }, this.#debounceMs)
  }

  /** Clears the timer and emits the current value. */
  flush(): void {
    if (this.#timer === null) {
      return
    }
    clearTimeout(this.#timer)

    this.#timer = null

    const value = this.#getValue()
    this.#emit(value)
  }
}
