/**
 * String-based check avoiding `instanceof` to fail across different bundles
 * due to duplicate class identities.
 */
export function isDactyloError(err: unknown): err is DactyloError {
  return err instanceof Error && err.name === 'DactyloError'
}

/**
 * Stable error categories for {@link DactyloError}.
 */
export type DactyloErrorCode =
  /** Unexpected failure; default when {@link DactyloError.wrap} receives a non-`DactyloError`. */
  | 'UNKNOWN'

  /** Unexpected invariant violation in the document. */
  | 'DOCUMENT_INVARIANT_VIOLATION'

  /** Unexpected bad configuration option. */
  | 'BAD_CONFIG_OPTION'

  /** Unexpected fractional position error when computing a position key. */
  | 'FRACTIONAL_POSITION'

  /** Unexpected collapsed range selection. */
  | 'RANGE_SELECTION_COLLAPSED'

  /** Unexpected range selection with no text spans. */
  | 'RANGE_SELECTION_NO_TEXT_SPANS'

  /** Failed to validate a transaction operations. */
  | 'VALIDATE_TRANSACTION_OPERATIONS'

  /** Failed to apply a transaction operations. */
  | 'APPLY_TRANSACTION_OPERATIONS'

  /** Failed to invert a transaction operations. */
  | 'INVERT_TRANSACTION_OPERATIONS'

  /** History is not allowed to execute. */
  | 'HISTORY_NOT_ALLOWED'

  /** Failed to build a transaction operations. */
  | 'BUILD_TRANSACTION_OPERATIONS'

  /** Block is not allowed to have inline content. */
  | 'BLOCK_NOT_ALLOWED_TO_HAVE_INLINE_CONTENT'

  /* Block has no content. */
  | 'BLOCK_HAS_NO_CONTENT'

  /** Failed to resolve a block in the document. */
  | 'UNKNOWN_BLOCK_IN_DOCUMENT'

  /** Unexpected invariant violation in discussions. */
  | 'DISCUSSIONS_INVARIANT_VIOLATION'

  /** Node is not found in the block. */
  | 'UNKNOWN_NODE_IN_BLOCK'

  /** No window selection found. */
  | 'NO_WINDOW_SELECTION'

  /** Unexpected failure when painting selection into the DOM. */
  | 'SELECTION_MANAGER_PAINTING'

  /** Failed to deserialize a document from JSON input. */
  | 'DESERIALIZE_DOCUMENT_JSON_INPUT'

  /**
   * Failed to run a {@link TransactionBatch}: nested too deep, another batch run is
   * already in flight, or undo/redo was called in the middle of a batch run.
   */
  | 'TRANSACTION_BATCH_NOT_ALLOWED'

/**
 * Typed error for Dactylo operations.
 *
 * Thrown by {@link Dactylo} and its methods for reporting failures
 * coming from underlying actions or unexpected errors.
 */
export class DactyloError extends Error {
  /** Category of the failure; see {@link DactyloErrorCode}. */
  readonly code: DactyloErrorCode

  /** `true` when the failure is deterministic and final (not retryable) */
  readonly permanent: boolean

  /**
   * Underlying error when this instance wraps a foreign failure.
   *
   * Preserved for debugging and monitoring. Prefer logging `cause` directly
   * rather than `JSON.stringify` on the whole error.
   */
  override readonly cause?: unknown

  constructor(opts: {
    code: DactyloErrorCode
    message: string
    permanent?: boolean
    cause?: unknown
  }) {
    super(opts.message)

    this.code = opts.code
    this.permanent = opts.permanent ?? false
    this.cause = opts.cause ?? undefined

    this.name = 'DactyloError'
  }

  /**
   * Build an {@link DactyloError} with optional hint and payload appended to the message.
   *
   * Used for failures where the message is constructed
   * deliberately (configuration errors, action errors, erc.).
   *
   * @example
   * ```ts
   * import { DactyloError } from '@sugardarius/dactylo'
   *
   * throw DactyloError.from('UNKNOWN', 'missing required credentials', {
   *   hint: 'actions/add-block',
   * })
   * ```
   */
  static from(opts: {
    code: DactyloErrorCode
    message: string
    cause?: unknown
    permanent?: boolean
    /** Short hint for the source of the error. */
    hint?: string
    /** Additional structured data for the error. */
    payload?: Record<string, unknown>
  }): DactyloError {
    let msg = `\n${opts.message}`

    if (opts.hint) {
      msg += `\nHint: ${opts.hint}`
    }

    if (opts.payload) {
      msg += `\nPayload: ${JSON.stringify(opts.payload)}`
    }

    return new DactyloError({
      cause: opts.cause,
      code: opts.code,
      message: msg,
      permanent: opts.permanent,
    })
  }

  /**
   * Normalize an unknown thrown value into an {@link DactyloError}.
   *
   * Returns the input unchanged when it is already an `DactyloError`. Otherwise
   * wraps it with {@link cause} set to the original value.
   *
   * @example
   * ```ts
   * import { DactyloError } from '@sugardarius/dactylo'
   *
   * try {
   *   await editor.marks.toggle('bold')
   * } catch (error) {
   *   throw DactyloError.wrap(error)
   * }
   * ```
   */
  static wrap(err: unknown): DactyloError {
    if (isDactyloError(err)) {
      return err
    }

    return new DactyloError({
      cause: err,
      code: 'UNKNOWN',
      message: err instanceof Error ? err.message : String(err),
    })
  }
}
