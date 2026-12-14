import { warn } from './console'
import {
  DOCUMENT_SLICE_HTML_ATTRIBUTE,
  TRANSFERRED_DATA_TYPE_NAME,
} from './constants'
import {
  serializeDocumentSliceToHtml,
  serializeDocumentSliceToJson,
  serializeDocumentSliceToPlainText,
  validateDocumentSliceJson,
} from './document-slice'
import type {
  DocumentSlice,
  DocumentSliceJson,
  DocumentSliceMentionText,
} from './document-slice'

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

  /** The document slice extracted from transferred data. */
  readonly data: DocumentSliceJson
}

/** Transferred data handled by {@link Dactylo}, keyed by MIME type. */
export interface TransferredDataByMimeType {
  readonly [TRANSFERRED_DATA_TYPE_NAME]: DactyloData
  readonly 'text/html': TextHtmlData
  readonly 'text/plain': TextPlainData
}

/** MIME types of transferred data handled by {@link Dactylo}. */
export type TransferredDataMimeType = keyof TransferredDataByMimeType

/** Discriminated union of all possible transferred data types handled by {@link Dactylo}. */
export type TransferredData = TransferredDataByMimeType[TransferredDataMimeType]

/**
 * Reads the raw {@link DocumentSliceJson} from its MIME type,
 * or from the {@link DOCUMENT_SLICE_HTML_ATTRIBUTE} embedded in `text/html`.
 * The HTML is parsed as an inert document: it's never inserted in the DOM.
 */
function readRawDocumentSliceJson(dataTransfer: DataTransfer): string | null {
  if (dataTransfer.types.includes(TRANSFERRED_DATA_TYPE_NAME)) {
    return dataTransfer.getData(TRANSFERRED_DATA_TYPE_NAME)
  }

  /** Skips parsing HTML from other apps, which can be large (e.g. Google Docs, Word). */
  const html = dataTransfer.getData('text/html')
  if (!html.includes(DOCUMENT_SLICE_HTML_ATTRIBUTE)) {
    return null
  }

  return (
    new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelector(`[${DOCUMENT_SLICE_HTML_ATTRIBUTE}]`)
      ?.getAttribute(DOCUMENT_SLICE_HTML_ATTRIBUTE) ?? null
  )
}

/** Reads {@link DactyloData}, or `null` when absent or malformed. */
function readDactyloData(dataTransfer: DataTransfer): DactyloData | null {
  const raw = readRawDocumentSliceJson(dataTransfer)
  if (!raw) {
    return null
  }

  try {
    const data: unknown = JSON.parse(raw)
    validateDocumentSliceJson(data)

    return { __type: 'dactylo', data }
  } catch {
    warn('Malformed Dactylo transferred data is ignored.')
    return null
  }
}

/** Readers of each handled MIME type, returning `null` when the data is absent. */
const TRANSFERRED_DATA_READERS: {
  readonly [M in TransferredDataMimeType]: (
    dataTransfer: DataTransfer,
  ) => TransferredDataByMimeType[M] | null
} = {
  [TRANSFERRED_DATA_TYPE_NAME]: readDactyloData,
  'text/html': (dataTransfer) =>
    dataTransfer.types.includes('text/html')
      ? { __type: 'text/html', content: dataTransfer.getData('text/html') }
      : null,
  'text/plain': (dataTransfer) =>
    dataTransfer.types.includes('text/plain')
      ? { __type: 'text/plain', text: dataTransfer.getData('text/plain') }
      : null,
}

/**
 * Reads the first available payload from a data transfer object,
 * trying the accepted MIME types in priority order.
 *
 * Returns `null` if the data transfer object is not available or none of the accepted types is.
 *
 * @example
 * ```ts
 * readTransferredData(dataTransfer, [TRANSFERRED_DATA_TYPE_NAME, 'text/plain'])
 * // → DactyloData | TextPlainData | null
 * ```
 */
export function readTransferredData<M extends TransferredDataMimeType>(
  dataTransfer: DataTransfer | null,
  accept: readonly M[],
): TransferredDataByMimeType[M] | null {
  if (!dataTransfer) {
    return null
  }

  for (const mimeType of accept) {
    const data = TRANSFERRED_DATA_READERS[mimeType](dataTransfer)
    if (data !== null) {
      return data
    }
  }

  return null
}

/**
 * Writes a {@link DocumentSlice} to a data transfer object as:
 *  - `application/x-dactylo-data` → lossless {@link DocumentSliceJson} for Dactylo editors.
 *  - `text/html` → semantic HTML for other rich-text apps, embedding the {@link DocumentSliceJson}.
 *  - `text/plain` → raw text, one line per block.
 */
export function writeTransferredDocumentSlice(
  dataTransfer: DataTransfer,
  slice: DocumentSlice,
  mentionText: DocumentSliceMentionText,
): void {
  const json = JSON.stringify(serializeDocumentSliceToJson(slice))

  dataTransfer.setData(TRANSFERRED_DATA_TYPE_NAME, json)
  dataTransfer.setData(
    'text/html',
    serializeDocumentSliceToHtml(slice, json, mentionText),
  )
  dataTransfer.setData(
    'text/plain',
    serializeDocumentSliceToPlainText(slice, mentionText),
  )
}
