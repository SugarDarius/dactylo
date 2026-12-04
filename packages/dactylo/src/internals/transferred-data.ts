import { TRANSFERRED_DATA_TYPE_NAME } from './constants'
import type { Relax } from './types'

/** Data type for plain text from transferred data. */
export interface TextPlainData {
  readonly __type: 'text/plain'

  /** The plain text from transferred data. */
  readonly text: string
}

/** Data type for HTML content from transferred data. */
export interface TextHtmlData {
  readonly __type: 'text/html'

  /** The HTML content from transferred data. */
  readonly content: string
}

/** Data type for Dactylo data from transferred data. */
export interface DactyloData {
  readonly __type: 'dactylo'

  /** The data extracted from transferred data. */
  // @todo: handle structured dactylo data
  readonly data: Record<string, unknown>
}

/** Discriminated union of all possible transferred data types handled by {@link Dactylo}. */
export type TransferredData = Relax<TextPlainData | TextHtmlData | DactyloData>

/**
 * Reads payload from a data transfer object.
 * Returns `null` if the data transfer object is not available or not handled.
 */
export function readTransferredData(
  dataTransfer: DataTransfer | null,
): TransferredData | null {
  if (!dataTransfer) {
    return null
  }

  const { types } = dataTransfer
  if (types.includes('text/plain')) {
    return {
      __type: 'text/plain',
      text: dataTransfer.getData('text/plain'),
    }
  }

  if (types.includes('text/html')) {
    return {
      __type: 'text/html',
      content: dataTransfer.getData('text/html'),
    }
  }

  if (types.includes(TRANSFERRED_DATA_TYPE_NAME)) {
    return {
      __type: 'dactylo',
      // @todo: handle structured dactylo data
      data: JSON.parse(dataTransfer.getData(TRANSFERRED_DATA_TYPE_NAME)),
    }
  }

  return null
}
