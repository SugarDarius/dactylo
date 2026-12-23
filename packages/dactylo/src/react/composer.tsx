import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react'

import type {
  DactyloCommandEvent,
  DactyloEditableEvent,
  DactyloErrorEvent,
  DactyloStaticConfig,
  DactyloToolEvent,
} from '../dactylo'
import type {
  BBM,
  CBM,
  DBM,
  HBM,
  IDD,
  LBNM,
  LNM,
  MNED,
  MNM,
  NBM,
  PBM,
  QBM,
  TNM,
} from '../internals/augmentation'
import { getBlockTypeLabel } from '../internals/blocks'
import type {
  Block,
  BlockId,
  BlockWithInlineContent,
  HeadingBlock,
  NumberedListItemBlock,
} from '../internals/blocks'
import {
  DISCUSSABLE_NODE_DISCUSSED_DATA_NAME,
  DISCUSSABLE_NODE_DISCUSSION_ID_DATA_NAME,
  DISCUSSABLE_NODE_DISCUSSION_LEVEL_DATA_NAME,
  DISCUSSABLE_NODE_DISCUSSION_UNRESOLVED_DATA_NAME,
  DISCUSSABLE_NODE_DISCUSSIONS_OVERLAP_IDS_DATA_NAME,
  EDITABLE_NODE_BOLD_MARK_DATA_NAME,
  EDITABLE_NODE_CODE_MARK_DATA_NAME,
  EDITABLE_NODE_EMPTY_DATA_NAME,
  EDITABLE_NODE_ITALIC_MARK_DATA_NAME,
  EDITABLE_NODE_STRIKETHROUGH_MARK_DATA_NAME,
  EDITABLE_NODE_SUBSCRIPT_MARK_DATA_NAME,
  EDITABLE_NODE_SUPERSCRIPT_MARK_DATA_NAME,
  EDITABLE_NODE_UNDERLINE_MARK_DATA_NAME,
  ROOT_ATTR_NAME,
} from '../internals/constants'
import type { DiscussionWithContext } from '../internals/discussion'
import type { DocumentState, DocumentStatus } from '../internals/document'
import type {
  DocumentJsonInput,
  InlineNodeJsonInput,
} from '../internals/document-json-input'
import type { DocumentJsonOutput } from '../internals/document-json-output'
import { paintTextForDOM } from '../internals/dom'
import {
  isPortaledPopupTarget,
  isTypingTarget,
  shouldReclaimCaretOnFocusEvent,
} from '../internals/dom-manager'
import type { EditorContext } from '../internals/editor-context'
import type { IMECompositionEvent } from '../internals/ime-composition-manager'
import type { InlineBufferPointer } from '../internals/inline-buffer'
import type { InlineDiscussion } from '../internals/inline-discussions'
import type {
  InlineNode,
  InlineNodeWithEditableText,
  NodeId,
} from '../internals/inline-nodes'
import { isMarkEnabled } from '../internals/marks'
import type { MarkKey, Marks } from '../internals/marks'
import type {
  InsertOrMoveBlockPosition,
  MutateBlockSpec,
  PatchMetadataPolicy,
} from '../internals/operations-builder'
import type { ResolveMentionsTextCallback } from '../internals/resolve-mentions-text'
import { isCursorSelection, isRangeSelection } from '../internals/selection'
import type {
  CursorSelection,
  RangeSelection,
  Selection,
  SelectionCoverageTopology,
} from '../internals/selection'
import { shallow } from '../internals/shallow'
import type {
  CommandTriggerBufferEvent,
  DocumentErrorEvent,
  DocumentReadyEvent,
  EmojisTriggerBufferEvent,
  MentionBufferEvent,
  MentionDidCreatedEvent,
  Transaction,
  TransactionSource,
} from '../internals/transaction'
import { noop } from '../internals/utils'
import {
  COMPOSER_EDITABLE_NAME,
  COMPOSER_ROOT_NAME,
} from './internals/constants'
import { createSafeContext } from './internals/context'
import { findLinkAnchorFromEventTarget, openLink } from './internals/dom'
import {
  useIsomorphicLayoutEffect,
  useStableCallback,
  useStableValue,
  useSyncExternalStoreWithSelector,
} from './internals/hooks'
import type {
  AnchorElementStore,
  ComposerContext,
  ComposerEditableContext,
} from './types'

// --- Anchor Element Store ──────────────────────-------------------

/** Creates a {@link AnchorElementStore}. */
export function createAnchorElementStore<
  T extends HTMLElement,
>(): AnchorElementStore<T> {
  const listeners = new Set<() => void>()
  let element: T | null = null

  return {
    getSnapshot: () => element,
    setElement: (next: T | null) => {
      if (element === next) {
        return
      }
      element = next
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

// --- Composer Context ─────────────────────────────────────────----

/** Provider and consumer for `<Composer.Root />`. */
export const { Provider: ComposerProvider, useContext: useComposer } =
  createSafeContext<ComposerContext>({
    errorMsg: `\`<${COMPOSER_ROOT_NAME} />\` is missing. Did you forget to wrap your component within it?`,
  })

/**
 * Returns the inline query anchor element.
 *
 * @example
 * ```tsx
 * const anchor = useInlineQueryAnchorElement()
 * console.log(anchor)
 * ```
 *
 * @private
 */
export function useInlineQueryAnchorElement(): HTMLSpanElement | null {
  const { iqaes } = useComposer()

  return useSyncExternalStore(
    iqaes.subscribe,
    iqaes.getSnapshot,
    iqaes.getSnapshot,
  )
}

// --- Editor Context Store ───────────────────────────--------------

/**
 * Subscribe to {@link EditorContext} and re-render only when
 * the selector changes (referentially or per `isEqual`).
 *
 * @example
 * ```tsx
 * const { state } = useEditorContextStore(({ state }) => state)
 * console.log(state)
 * ```
 *
 * @private
 */
export function useEditorContextStore<S>(
  selector: (context: EditorContext) => S,
  isEqual?: (a: S, b: S) => boolean,
): S {
  const selectorRef = useRef(selector)
  const { editor } = useComposer()

  useIsomorphicLayoutEffect(() => {
    selectorRef.current = selector
  })

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() => editor.getContext())

  const stableSelector = useStableCallback((context: EditorContext) =>
    selectorRef.current(context),
  )

  return useSyncExternalStoreWithSelector(
    subscribe,
    getSnapshot,
    getSnapshot,
    stableSelector,
    isEqual,
  )
}

/**
 * Subscribe to the {@link DocumentState} and re-render only when
 * the query result changes (referentially or per `isEqual`).
 *
 * @private
 */
export function useDocumentStateQueryStore<T>(
  query: () => T,
  isEqual: (a: T, b: T) => boolean,
): T {
  const selectorRef = useRef(() => query())
  const { editor } = useComposer()

  useIsomorphicLayoutEffect(() => {
    selectorRef.current = () => query()
  })

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() => editor.getContext().state)
  const stableSelector = useStableCallback(() => selectorRef.current())

  return useSyncExternalStoreWithSelector(
    subscribe,
    getSnapshot,
    getSnapshot,
    stableSelector,
    isEqual,
  )
}

// --- Editor ─────────────────────────────────────────--------------

/**
 * Returns the editor {@link DactyloStaticConfig}.
 *
 * @example
 * ```tsx
 * const config = useEditorConfig()
 * console.log(config)
 * ```
 */
export function useEditorConfig(): DactyloStaticConfig {
  const { editor } = useComposer()
  const config = useStableValue(editor.config)

  return config
}

/**
 * Returns whether the editor is editable.
 *
 * @example
 * ```tsx
 * const canEdit = useCanEdit()
 * ```
 */
export function useCanEdit(): boolean {
  const { editor } = useComposer()

  const subscribe = useStableCallback(
    editor.events.editable.subscribe.bind(editor),
  )
  const getSnapshot = useStableCallback(() => editor.canEdit())

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Callback to set the editor to editable or not. */
export type UseSetEditableReturnType = (
  next: boolean,
  source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
) => void

/**
 * Returns a function to set the editor to editable or not.
 *
 * @example
 * ```tsx
 * const setEditable = useSetEditable()
 *
 * setEditable(true)
 * setEditable(false, 'ai-agent')
 * ```
 */
export function useSetEditable(): UseSetEditableReturnType {
  const { editor } = useComposer()
  return useStableCallback(
    (
      next: boolean,
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ): void => {
      editor.setEditable(next, source)
    },
  )
}

/**
 * Get informed when the editor is editable or not.
 * When not editable, the editor is in read-only mode.
 *
 * @example
 * ```tsx
 * useEditableListener(({ editable }) => {
 *   console.log(editable)
 * })
 * ```
 */
export function useEditableListener(
  listener: (event: DactyloEditableEvent) => void,
): void {
  const { editor } = useComposer()

  const stableListener = useStableCallback((event: DactyloEditableEvent) => {
    listener(event)
  })

  useEffect(
    () => editor.events.editable.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Returns whether the document is empty.
 *
 * @example
 * ```tsx
 * const isEmpty = useIsDocumentEmpty()
 * console.log(isEmpty)
 * ```
 */
export function useIsDocumentEmpty(): boolean {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() => editor.document.tools.isEmpty())

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Document commands and tools return type. */
export interface UseDocumentReturnType {
  /**
   * Whether the document is empty.
   *
   * A document is considered as empty when:
   *  - There is only one block
   *  - This block is a {@link BlockWithInlineContent} whose content is
   *    one unmarked empty {@link TextNode} (canonical empty inline content).
   *
   * A lone empty heading, quote, or list item counts as empty.
   *
   * @example
   * ```tsx
   * const { isEmpty } = useDocument()
   * console.log(isEmpty())
   * ```
   */
  readonly isEmpty: () => boolean

  /**
   * Clears the document by resetting the {@link DocumentState}
   * to an empty state: creates a single {@link ParagraphBlock} owning a single {@link TextNode}.
   *
   * Returns a boolean indicating whether the document was cleared or not.
   *
   * @example
   * ```tsx
   * const { clear } = useDocument()
   *
   * clear()
   * clear('ai-agent')
   * ```
   */
  readonly clear: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Replaces the document with {@link DocumentJsonInput} or a markdown string.
   *
   * Same inbound contract as `initialContent` option.
   * A string is markdown. Use JSON to round-trip mentions, discussions,
   * and metadata. Re-importing mints new ids and posKeys.
   *
   * Empty JSON (`{ blocks: [] }`) or empty markdown does not replace the current document.
   *
   * Returns a boolean indicating whether the document was replaced or not.
   *
   * @example
   * ```tsx
   * const { replace } = useDocument()
   *
   * // with markdown string
   * replace('# Hello')
   * replace('# Hello', 'ai-agent')
   *
   * // with structured JSON input
   * replace({
   *   blocks: [
   *     { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
   *   ],
   * })
   * ```
   */
  readonly replace: (
    content: DocumentJsonInput | string,
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns document commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, clear, replace } = useDocument()
 * ```
 */
export function useDocument(): UseDocumentReturnType {
  const { editor } = useComposer()

  const isEmpty = useStableCallback(() => editor.document.tools.isEmpty())

  const clear = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.document.commands.clear(source),
  )

  const replace = useStableCallback(
    (
      content: DocumentJsonInput | string,
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.document.commands.replace(content, source),
  )

  return { isEmpty, clear, replace }
}

/**
 * Returns the current document status from the {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const status = useDocumentStatus()
 * console.log(status)
 * ```
 */
export function useDocumentStatus(): DocumentStatus {
  const { editor } = useComposer()

  const subscribe = useStableCallback(
    editor.events.documentStatus.subscribe.bind(editor),
  )
  const getSnapshot = useStableCallback(() => editor.getDocumentStatus())

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Get informed when the document status changes.
 *
 * @example
 * ```tsx
 * useDocumentStatusListener((status) => {
 *   console.log(status)
 * })
 * ```
 */
export function useDocumentStatusListener(
  listener: (status: DocumentStatus) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.documentStatus.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed **once** when the document is ready to work with.
 *
 * @example
 * ```tsx
 * useDocumentReadyListener(() => {
 *   console.log('Document is ready to work with')
 * })
 * ```
 */
export function useDocumentReadyListener(
  listener: (event: DocumentReadyEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.documentReady.subscribeOnce(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed once when the document is in error state.
 *
 * @example
 * ```tsx
 * useDocumentErrorListener((event) => {
 *   console.log('Document is in error state', event.error)
 * })
 * ```
 */
export function useDocumentErrorListener(
  listener: (event: DocumentErrorEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.documentError.subscribeOnce(stableListener),
    [editor, stableListener],
  )
}

// --- Document State ─────────────────────────────────────────------

/**
 * Returns the {@link DocumentState} from the {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const state = useDocumentState()
 * console.log(state)
 * ```
 */
export function useDocumentState(): DocumentState {
  return useEditorContextStore(({ state }) => state)
}

/**
 * Returns the block order by id from the {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const blockOrderById = useBlockOrderById()
 * console.log(blockOrderById)
 * ```
 */
export function useBlockOrderById(): readonly BlockId[] {
  return useEditorContextStore(({ state }) => state.blockOrderById, shallow)
}

/**
 * Returns a {@link Block} from the {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const block = useBlock(blockId)
 * console.log(block)
 * ```
 */
export function useBlock(blockId: BlockId): Block | null {
  return useEditorContextStore(
    ({ state }) => state.blocks.get(blockId) ?? null,
    shallow,
  )
}

// --- Selection ─────────────────────────────────────────-----------

/**
 * Returns the {@link Selection} or `null`from the {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const selection = useSelection()
 * console.log(selection)
 * ```
 */
export function useSelection(): Selection | null {
  return useEditorContextStore(({ selection }) => selection, shallow)
}

/**
 * Returns the {@link CursorSelection} or `null` from the {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const cursorSelection = useCursorSelection()
 * console.log(cursorSelection)
 * ```
 */
export function useCursorSelection(): CursorSelection | null {
  return useEditorContextStore(({ selection }) => {
    if (!isCursorSelection(selection)) {
      return null
    }

    return selection
  }, shallow)
}

/**
 * REturns the {@link RangeSelection} or `null` from the {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const rangeSelection = useRangeSelection()
 * console.log(rangeSelection)
 * ```
 */
export function useRangeSelection(): RangeSelection | null {
  return useEditorContextStore(({ selection }) => {
    if (!isRangeSelection(selection)) {
      return null
    }

    return selection
  }, shallow)
}

/** Focus commands return type. */
export interface UseFocusReturnType {
  /**
   * Blurs the editor by clearing the selection.
   *
   * @example
   * ```tsx
   * const { blur } = useFocus()
   *
   * blur()
   * blur('ai-agent')
   * ```
   */
  readonly blur: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => void

  /**
   * Focus the editor by placing a collapsed cursor at the end of the document.
   *
   * @example
   * ```tsx
   * const { focus } = useFocus()
   *
   * focus()
   * focus('ai-agent')
   * ```
   */
  readonly focus: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => void
}

/**
 * Returns focus commands.
 *
 * @example
 * ```tsx
 * const { focus, blur } = useFocus()
 * ```
 */
export function useFocus(): UseFocusReturnType {
  const { editor } = useComposer()

  const focus = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.selection.commands.focus(source),
  )

  const blur = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.selection.commands.blur(source),
  )

  return {
    blur,
    focus,
  }
}

/**
 * Returns whether the editor is focused.
 *
 * @example
 * ```tsx
 * const isFocused = useIsFocused()
 * console.log(isFocused)
 * ```
 */
export function useIsFocused(): boolean {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.selection.tools.isFocused(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns whether the block has an active selection.
 *
 * @example
 * ```tsx
 * const selected = useIsSelectedBlock(blockId)
 * console.log(selected)
 * ```
 */
export function useIsSelectedBlock(blockId: BlockId): boolean {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.selection.tools.isBlockWithActiveSelection(blockId),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

// --- Marks ─────────────────────────────────────────---------------

/** Mark tools and commands return type. */
export interface UseMarksReturnType {
  /**
   * Whether a mark is active or not depending from the selection.
   *
   * @example
   * ```tsx
   * const { isActive } = useMarks()
   *
   * console.log(isActive('bold'))
   * ```
   */
  readonly isActive: (mark: MarkKey) => boolean

  /**
   * Toggle a mark on or off via the pipeline.
   *
   * @example
   * ```tsx
   * const { toggle } = useMarks()
   *
   * toggle('bold')
   * toggle('bold', 'ai-agent')
   * ```
   */
  readonly toggle: (
    mark: MarkKey,
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => void
}

/**
 * Returns mark tools and commands.
 *
 * @example
 * ```tsx
 * const { isActive, toggle } = useMarks()
 * ```
 */
export function useMarks(): UseMarksReturnType {
  const { editor } = useComposer()

  const isActive = useStableCallback((mark: MarkKey) =>
    editor.marks.tools.isActive(mark),
  )

  const toggle = useStableCallback(
    (mark: MarkKey, source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.marks.commands.toggle(mark, source),
  )

  return { isActive, toggle }
}

/** Mark tool and command return type for a given {@link MarkKey}. */
export interface UseMarkReturnType {
  /**
   * Whether the mark is active.
   *
   * @example
   * ```tsx
   * const { active } = useMark('bold')
   *
   * console.log(active)
   * ```
   */
  readonly active: boolean

  /**
   * Toggle the mark on or off via the pipeline.
   *
   * @example
   * ```tsx
   * const { toggle } = useMark('bold')
   *
   * toggle()
   * toggle('ai-agent')
   * ```
   */
  readonly toggle: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => void
}

/**
 * Returns for a given {@link MarkKey}:
 *  - Whether the mark is active
 *  - A `toggle` callback to enable of disable the mark
 *
 * @example
 * ```tsx
 * const { active, toggle } = useMark('bold')
 * ```
 */
export function useMark(mark: MarkKey): UseMarkReturnType {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() => editor.marks.tools.isActive(mark))

  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const toggle = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.marks.commands.toggle(mark, source),
  )

  return { active, toggle }
}

// --- Composer ------─────────────────────────────────────────------

/** Composer input commands return type. */
export interface UseComposerInputReturnType {
  /**
   * Sends an input event to the editor and returns a boolean indicating whether the event was processed or not.
   * Input events are triggered by user actions such as typing, pasting, or selecting text.
   *
   * Use it to handle `beforeinput` event to get real user intent and get:
   *  - inserted characters from typing
   *  - delete intents from cut/delete
   *  - data transfer from paste
   *
   * Using `beforeinput` event handler is meant to be used to get intent before mutating DOM and
   * for IME composition and be compliant with virtual mobile keyboards (iOS and Android)
   * by telling us "What's being inserted", not just "What's being pressed".
   *
   * @example
   * ```tsx
   * const { sendInput } = useComposerInput()
   * sendInput(event)
   * ```
   */
  readonly sendInput: (event: InputEvent) => boolean

  /**
   * Send a keydown event to the editor and returns a boolean indicating whether the event was processed or not.
   * Keydown events are triggered by user actions such as undo/redo, copy, select-all, …
   *
   * Use it to handle events like `onKeyDown` to get real user intent and get:
   *  - undo/redo from history
   *  - copy intents from clipboard
   *  - select-all/deselect from keyboard
   *  - arrow navigation from keyboard
   *
   * @example
   * ```tsx
   * const { sendKeydown } = useComposerInput()
   * sendKeydown(event)
   * ```
   */
  readonly sendKeydown: (event: KeyboardEvent) => boolean
}

/**
 * Returns composer input commands.
 *
 * @example
 * ```tsx
 * const { sendInput, sendKeydown } = useComposerInput()
 * ```
 */
export function useComposerInput(): UseComposerInputReturnType {
  const { editor } = useComposer()

  const sendInput = useStableCallback((event: InputEvent) =>
    editor.composer.commands.sendInput(event),
  )

  const sendKeydown = useStableCallback((event: KeyboardEvent) =>
    editor.composer.commands.sendKeydown(event),
  )

  return { sendInput, sendKeydown }
}

// --- DOM ------─────────────────────────────────────────-----------

/**
 * Returns the DOM active range from {@link EditorContext}.
 *
 * @example
 * ```tsx
 * const domActiveRange = useDomActiveRange()
 * console.log(domActiveRange)
 * ```
 */
export function useDomActiveRange(): Range | null {
  const selectorRef = useRef<() => Range | null>(() =>
    editor.dom.tools.getActiveRange(),
  )
  const { editor } = useComposer()

  useIsomorphicLayoutEffect(() => {
    selectorRef.current = () => editor.dom.tools.getActiveRange()
  })

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() => editor.getContext())
  const stableSelector = useStableCallback(() => selectorRef.current())

  return useSyncExternalStoreWithSelector(
    subscribe,
    getSnapshot,
    getSnapshot,
    stableSelector,
  )
}

// --- Blocks ------─────────────────────────────────────────--------

/** {@link Block}s shared commands and tools return type */
export interface UseBlocksReturnType {
  /**
   * Duplicates a {@link Block} by ID.
   *
   * Returns the {@link BlockId} of the duplicated block on success,
   * or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { duplicate } = useBlocks()
   *
   * const blockId = duplicate(blockId)
   * const blockId = duplicate(blockId, 'ai-agent')
   * ```
   */
  readonly duplicate: (
    blockId: BlockId,
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Moves a {@link Block} by ID to a new document position.
   * Returns a boolean indicating whether the move command was successful.
   *
   * @example
   * ```tsx
   * const { move } = useBlocks()
   *
   * move(blockId, { type: 'after', blockId: targetId })
   * move(blockId, { type: 'start' }, 'ai-agent')
   * ```
   */
  readonly move: (
    blockId: BlockId,
    pos: InsertOrMoveBlockPosition,
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Mutates a {@link Block} type into another one by ID.
   *
   * Applies only to blocks with inline content.
   * By defaults metadata is reset to the initial metadata of the new block type.
   *
   * Returns a boolean indicating whether the mutate command was successful.
   *
   * @example
   * ```tsx
   * const { mutate } = useBlocks()
   *
   * mutate(blockId, { kind: 'to_paragraph' })
   * mutate(blockId, { kind: 'to_paragraph' }, 'ai-agent')
   * ```
   */
  readonly mutate: (
    blockId: BlockId,
    spec: MutateBlockSpec,
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Deletes a {@link Block} from the document state by ID.
   *
   * Returns a boolean indicating whether the delete command was successful.
   *
   * @example
   * ```tsx
   * const { remove } = useBlocks()
   *
   * remove(blockId)
   * remove(blockId, 'ai-agent')
   * ```
   */
  readonly remove: (
    blockId: BlockId,
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Reads a {@link Block} from the {@link DocumentState} by its ID.
   * Returns `null` if the block is not in the document.
   *
   * @example
   * ```tsx
   * const { read } = useBlocks()
   *
   * const block = read(blockId)
   * console.log(block)
   * ```
   */
  readonly read: (blockId: BlockId) => Block | null
}

/**
 * Returns {@link Block}s shared commands.
 *
 * @example
 * ```tsx
 * const {
 *   duplicate,
 *   move,
 *   mutate,
 *   remove,
 *   read,
 * } = useBlocks()
 * ```
 */
export function useBlocks(): UseBlocksReturnType {
  const { editor } = useComposer()

  const duplicate = useStableCallback(
    (
      blockId: BlockId,
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.blocks.commands.duplicate(blockId, source),
  )

  const move = useStableCallback(
    (
      blockId: BlockId,
      pos: InsertOrMoveBlockPosition,
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.blocks.commands.move(blockId, pos, source),
  )

  const mutate = useStableCallback(
    (
      blockId: BlockId,
      spec: MutateBlockSpec,
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.blocks.commands.mutate(blockId, spec, source),
  )

  const remove = useStableCallback(
    (
      blockId: BlockId,
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.blocks.commands.delete(blockId, source),
  )

  const read = useStableCallback((blockId: BlockId) =>
    editor.blocks.tools.read(blockId),
  )

  return {
    duplicate,
    move,
    mutate,
    remove,
    read,
  }
}

/** {@link ParagraphBlock}s commands and tools return type */
export interface UseParagraphsReturnType {
  /**
   * Inserts a {@link ParagraphBlock} into the document based on the given position.
   * By defaults it inserts after the current selection and set the selection to the end of the inserted block.
   *
   * You can insert content by providing the `content` property.
   * Metadata can be set by providing the `metadata` property.
   *
   * Returns the {@link BlockId} of the inserted paragraph block on success,
   * or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useParagraphs()
   *
   * insert({ pos: { type: 'end'}, metadata: { fontColor: 'purple' } })
   * insert({content: [{ type: 'text', text: 'Hello' }], metadata: { fontColor: 'purple' } })
   * insert({}, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      pos?: InsertOrMoveBlockPosition
      content?: InlineNodeJsonInput[]
      metadata?: PBM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Patches a {@link ParagraphBlock} by its ID.
   *
   * You can patch the `content` property to update the content of the paragraph block.
   * You can patch the `metadata` property.
   *
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * @example
   * ```tsx
   * const { patch } = useParagraphs()
   *
   * patch(blockId, { metadata: { fontColor: 'red' }  })
   * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
   * patch(blockId, {}, 'ai-agent')
   * ```
   */
  readonly patch: (
    blockId: BlockId,
    opts: {
      content?: InlineNodeJsonInput[]
      metadata?: { value: PBM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns whether the paragraph block has no inline content.
   *
   * @example
   * ```tsx
   * const { isEmpty } = useParagraphs()
   * console.log(isEmpty(blockId))
   * ```
   */
  readonly isEmpty: (blockId: BlockId) => boolean
}

/**
 * Returns {@link ParagraphBlock}s commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useParagraphs()
 * ```
 */
export function useParagraphs(): UseParagraphsReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        pos?: InsertOrMoveBlockPosition
        content?: InlineNodeJsonInput[]
        metadata?: PBM
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.insert(
        {
          pos: opts?.pos,
          spec: {
            metadata: opts?.metadata,
            content: opts?.content,
            type: 'paragraph',
          },
        },
        source,
      ),
  )

  const patch = useStableCallback(
    (
      blockId: BlockId,
      opts: {
        content?: InlineNodeJsonInput[]
        metadata?: { value: PBM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.patch(
        {
          blockId,
          spec: {
            content: opts.content,
            metadata: opts.metadata,
            type: 'paragraph',
          },
        },
        source,
      ),
  )

  const isEmpty = useStableCallback((blockId: BlockId): boolean => {
    const emptiness = editor.blocks.tools.isWithEmptyInlineContent(blockId)
    return emptiness === 'empty'
  })

  return {
    insert,
    isEmpty,
    patch,
  }
}

/** {@link QuoteBlock}s commands and tools return type */
export interface UseQuotesReturnType {
  /**
   * Inserts a {@link QuoteBlock} into the document based on the given position.
   * By defaults it inserts after the current selection and set the selection to the end of the inserted block.
   *
   * You can insert content by providing the `content` property.
   * Metadata can be set by providing the `metadata` property.
   *
   * Returns the {@link BlockId} of the inserted quote block on success,
   * or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useQuotes()
   *
   * insert({ pos: { type: 'end' } })
   * insert({ content: [{ type: 'text', text: 'This is a quote' }], metadata: { fontColor: 'purple' } })
   * insert({}, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      pos?: InsertOrMoveBlockPosition
      content?: InlineNodeJsonInput[]
      metadata?: QBM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Patches a {@link QuoteBlock} by its ID.
   *
   * You can patch the `content` property to update the content of the quote block.
   * You can patch the `metadata` property.
   *
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * @example
   * ```tsx
   * const { patch } = useQuotes()
   *
   * patch(blockId, { metadata: { fontColor: 'red' }  })
   * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
   * patch(blockId, {}, 'ai-agent')
   * ```
   */
  readonly patch: (
    blockId: BlockId,
    opts: {
      content?: InlineNodeJsonInput[]
      metadata?: { value: QBM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns whether the quote block has no inline content.
   *
   * @example
   * ```tsx
   * const { isEmpty } = useQuotes()
   * console.log(isEmpty(blockId))
   * ```
   */
  readonly isEmpty: (blockId: BlockId) => boolean
}

/**
 * Returns {@link QuoteBlock}s commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useQuotes()
 * ```
 */
export function useQuotes(): UseQuotesReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        pos?: InsertOrMoveBlockPosition
        content?: InlineNodeJsonInput[]
        metadata?: QBM
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.insert(
        {
          pos: opts?.pos,
          spec: {
            metadata: opts?.metadata,
            content: opts?.content,
            type: 'quote',
          },
        },
        source,
      ),
  )

  const patch = useStableCallback(
    (
      blockId: BlockId,
      opts: {
        content?: InlineNodeJsonInput[]
        metadata?: { value: QBM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.patch(
        {
          blockId,
          spec: {
            content: opts?.content,
            metadata: opts?.metadata,
            type: 'quote',
          },
        },
        source,
      ),
  )

  const isEmpty = useStableCallback((blockId: BlockId): boolean => {
    const emptiness = editor.blocks.tools.isWithEmptyInlineContent(blockId)
    return emptiness === 'empty'
  })

  return {
    insert,
    isEmpty,
    patch,
  }
}

/** {@link HeadingBlock}s commands and tools return type */
export interface UseHeadingsReturnType {
  /**
   * Inserts a {@link HeadingBlock} into the document based on the given position.
   * By defaults it inserts after the current selection and set the selection to the end of the inserted block.
   *
   * You can insert content by providing the `content` property.
   * Metadata can be set by providing the `metadata` property.
   */
  readonly insert: (
    level: HeadingBlock['level'],
    opts?: {
      pos?: InsertOrMoveBlockPosition
      content?: InlineNodeJsonInput[]
      metadata?: HBM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Patches a {@link HeadingBlock} by its ID.
   *
   * You can patch the `level` property to update the level of the heading block.
   * You can patch the `content` property to update the content of the heading block.
   *
   * Metadata can be set by providing the `metadata` property.
   */
  readonly patch: (
    blockId: BlockId,
    opts: {
      level?: HeadingBlock['level']
      content?: InlineNodeJsonInput[]
      metadata?: { value: HBM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns whether the heading block has no inline content.
   *
   * @example
   * ```tsx
   * const { isEmpty } = useHeadings()
   * console.log(isEmpty(blockId))
   * ```
   */
  readonly isEmpty: (blockId: BlockId) => boolean
}

/**
 * Returns {@link HeadingBlock}s commands and tools.
 *
 * @example
 * ```tsx
 * const { iEmpty, insert, patch } = useHeadings()
 * ```
 */
export function useHeadings(): UseHeadingsReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      level: HeadingBlock['level'],
      opts?: {
        pos?: InsertOrMoveBlockPosition
        content?: InlineNodeJsonInput[]
        metadata?: HBM
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.insert(
        {
          pos: opts?.pos,
          spec: {
            level,
            metadata: opts?.metadata,
            content: opts?.content,
            type: 'heading',
          },
        },
        source,
      ),
  )

  const patch = useStableCallback(
    (
      blockId: BlockId,
      opts: {
        level?: HeadingBlock['level']
        content?: InlineNodeJsonInput[]
        metadata?: { value: HBM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.patch(
        {
          blockId,
          spec: {
            level: opts?.level,
            content: opts?.content,
            metadata: opts?.metadata,
            type: 'heading',
          },
        },
        source,
      ),
  )

  const isEmpty = useStableCallback((blockId: BlockId): boolean => {
    const emptiness = editor.blocks.tools.isWithEmptyInlineContent(blockId)
    return emptiness === 'empty'
  })

  return {
    insert,
    isEmpty,
    patch,
  }
}

/** {@link DividerBlock}s commands and tools return type */
export interface UseDividersReturnType {
  /**
   * Inserts a {@link DividerBlock} into the document based on the given position.
   * By defaults it inserts after the current selection and set the selection to the end of the inserted block.
   *
   * You can insert content by providing the `content` property.
   * Metadata can be set by providing the `metadata` property.
   *
   * Returns the {@link BlockId} of the inserted divider block on success,
   * or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useDividers()
   *
   * insert()
   * insert({ pos: { type: 'end' } })
   * insert({}, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      pos?: InsertOrMoveBlockPosition
      metadata?: DBM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Patches a {@link DividerBlock} by its ID.
   *
   * Metadata can be set by providing the `metadata` property.
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * @example
   * ```tsx
   * const { patch } = useDividers()
   *
   * patch(blockId, { metadata: { bgColor: 'red' }  })
   * patch(blockId, {}, 'ai-agent')
   * ```
   */
  readonly patch: (
    blockId: BlockId,
    opts: {
      metadata?: { value: DBM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns {@link DividerBlock}s commands.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useDividers()
 *
 * // commands
 * insert()
 * insert({ pos: { type: 'end' } })
 * insert({}, 'ai-agent')
 *
 * patch(blockId, { metadata: { bgColor: 'red' }  })
 * patch(blockId, {}, 'ai-agent')
 * ```
 */
export function useDividers(): UseDividersReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        pos?: InsertOrMoveBlockPosition
        metadata?: DBM
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.insert(
        {
          pos: opts?.pos,
          spec: {
            metadata: opts?.metadata,
            type: 'divider',
          },
        },
        source,
      ),
  )

  const patch = useStableCallback(
    (
      blockId: BlockId,
      opts: {
        metadata?: { value: DBM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.patch(
        {
          blockId,
          spec: {
            metadata: opts?.metadata,
            type: 'divider',
          },
        },
        source,
      ),
  )

  return {
    insert,
    patch,
  }
}

/** {@link BulletListItemBlock}s commands and tools return type */
export interface UseBulletListsReturnType {
  /**
   * Inserts a {@link BulletListItemBlock} into the document based on the given position.
   * By defaults it inserts after the current selection and set the selection to the end of the inserted block.
   *
   * You can insert content by providing the `content` property.
   * Metadata can be set by providing the `metadata` property.
   *
   * Returns the {@link BlockId} of the inserted bullet list item block on success,
   * or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useBulletLists()
   *
   * insert()
   * insert({ pos: { type: 'end' } })
   * insert({ content: [{ type: 'text', text: 'This is a bullet list item' }], metadata: { fontColor: 'purple' } })
   * insert({}, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      pos?: InsertOrMoveBlockPosition
      content?: InlineNodeJsonInput[]
      metadata?: BBM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Patches a {@link BulletListItemBlock} by its ID.
   *
   * You can patch the `content` property to update the content of the bullet list item block.
   * You can patch the `metadata` property.
   *
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * @example
   * ```tsx
   * const { patch } = useBulletLists()
   *
   * patch(blockId, { metadata: { frontColor: 'red' }  })
   * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
   * patch(blockId, {}, 'ai-agent')
   * ```
   */
  readonly patch: (
    blockId: BlockId,
    opts: {
      content?: InlineNodeJsonInput[]
      metadata?: { value: BBM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns whether the bullet list item block has no inline content.
   *
   * @example
   * ```tsx
   * const { isEmpty } = useBulletLists()
   * console.log(isEmpty(blockId))
   * ```
   */
  readonly isEmpty: (blockId: BlockId) => boolean
}

/*
 * Returns {@link BulletListItemBlock}s commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useBulletLists()
 * ```
 */
export function useBulletLists(): UseBulletListsReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        pos?: InsertOrMoveBlockPosition
        content?: InlineNodeJsonInput[]
        metadata?: BBM
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.insert(
        {
          pos: opts?.pos,
          spec: {
            metadata: opts?.metadata,
            content: opts?.content,
            type: 'bullet_list_item',
          },
        },
        source,
      ),
  )

  const patch = useStableCallback(
    (
      blockId: BlockId,
      opts: {
        content?: InlineNodeJsonInput[]
        metadata?: { value: BBM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.patch(
        {
          blockId,
          spec: {
            content: opts?.content,
            metadata: opts?.metadata,
            type: 'bullet_list_item',
          },
        },
        source,
      ),
  )

  const isEmpty = useStableCallback((blockId: BlockId): boolean => {
    const emptiness = editor.blocks.tools.isWithEmptyInlineContent(blockId)
    return emptiness === 'empty'
  })

  return {
    insert,
    isEmpty,
    patch,
  }
}

/** {@link NumberedListItemBlock}s commands and tools return type */
export interface UseNumberedListsReturnType {
  /**
   * Inserts a {@link NumberedListItemBlock} into the document based on the given position.
   * By defaults it inserts after the current selection and set the selection to the end of the inserted block.
   *
   * You can insert content by providing the `content` property.
   * Metadata can be set by providing the `metadata` property.
   *
   * Returns the {@link BlockId} of the inserted numbered list item block on success,
   * or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useNumberedLists()
   *
   * insert()
   * insert({ pos: { type: 'end' } })
   * insert({ content: [{ type: 'text', text: 'This is a numbered list item' }], metadata: { fontColor: 'purple' } })
   * insert({}, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      pos?: InsertOrMoveBlockPosition
      variant?: NumberedListItemBlock['variant']
      content?: InlineNodeJsonInput[]
      metadata?: NBM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Patches a {@link NumberedListItemBlock} by its ID.
   *
   * You can patch the `variant` property to update the variant of the numbered list item block.
   * You can patch the `content` property to update the content of the numbered list item block.
   * You can patch the `metadata` property.
   *
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * @example
   * ```tsx
   * const { patch } = useNumberedLists()
   *
   * patch(blockId, { variant: '1' })
   * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
   * patch(blockId, {}, 'ai-agent')
   * ```
   */
  readonly patch: (
    blockId: BlockId,
    opts: {
      variant?: NumberedListItemBlock['variant']
      content?: InlineNodeJsonInput[]
      metadata?: { value: NBM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns whether the numbered list item block has no inline content.
   *
   * @example
   * ```tsx
   * const { isEmpty } = useNumberedLists()
   * console.log(isEmpty(blockId))
   * ```
   */
  readonly isEmpty: (blockId: BlockId) => boolean
}

/**
 * Returns {@link NumberedListItemBlock}s commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useNumberedLists()
 * ```
 */
export function useNumberedLists(): UseNumberedListsReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        pos?: InsertOrMoveBlockPosition
        variant?: NumberedListItemBlock['variant']
        content?: InlineNodeJsonInput[]
        metadata?: NBM
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.insert(
        {
          pos: opts?.pos,
          spec: {
            metadata: opts?.metadata,
            content: opts?.content,
            type: 'numbered_list_item',
            variant: opts?.variant,
          },
        },
        source,
      ),
  )

  const patch = useStableCallback(
    (
      blockId: BlockId,
      opts: {
        variant?: NumberedListItemBlock['variant']
        content?: InlineNodeJsonInput[]
        metadata?: { value: NBM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.patch(
        {
          blockId,
          spec: {
            content: opts?.content,
            metadata: opts?.metadata,
            type: 'numbered_list_item',
            variant: opts?.variant,
          },
        },
        source,
      ),
  )

  const isEmpty = useStableCallback((blockId: BlockId): boolean => {
    const emptiness = editor.blocks.tools.isWithEmptyInlineContent(blockId)
    return emptiness === 'empty'
  })

  return {
    insert,
    isEmpty,
    patch,
  }
}

/** {@link CheckboxListItemBlock}s commands and tools return type */
export interface UseCheckboxListsReturnType {
  /**
   * Inserts a {@link CheckboxListItemBlock} into the document based on the given position.
   * By defaults it inserts after the current selection and set the selection to the end of the inserted block.
   *
   * You can insert content by providing the `content` property.
   * Metadata can be set by providing the `metadata` property.
   *
   * Returns the {@link BlockId} of the inserted checkbox list item block on success,
   * or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useCheckboxLists()
   *
   * insert()
   * insert({ pos: { type: 'end' } })
   * insert({ content: [{ type: 'text', text: 'This is a checkbox list item' }], metadata: { fontColor: 'purple' } })
   * insert({}, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      pos?: InsertOrMoveBlockPosition
      content?: InlineNodeJsonInput[]
      metadata?: CBM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => BlockId | null

  /**
   * Patches a {@link CheckboxListItemBlock} by its ID.
   *
   * You can patch the `checked` property to update the checkbox state.
   * You can patch the `content` property to update the content of the checkbox list item block.
   * You can patch the `metadata` property.
   *
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * @example
   * ```tsx
   * const { patch } = useCheckboxLists()
   *
   * patch(blockId, { checked: true })
   * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
   * patch(blockId, {}, 'ai-agent')
   * ```
   */
  readonly patch: (
    blockId: BlockId,
    opts: {
      checked?: boolean
      content?: InlineNodeJsonInput[]
      metadata?: { value: CBM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns whether the checkbox list item block has no inline content.
   *
   * @example
   * ```tsx
   * const { isEmpty } = useCheckboxLists()
   * console.log(isEmpty(blockId))
   * ```
   */
  readonly isEmpty: (blockId: BlockId) => boolean
}

/**
 * Returns {@link CheckboxListItemBlock}s commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useCheckboxLists()
 * ```
 */
export function useCheckboxLists(): UseCheckboxListsReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        pos?: InsertOrMoveBlockPosition
        content?: InlineNodeJsonInput[]
        metadata?: CBM
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.insert(
        {
          pos: opts?.pos,
          spec: {
            metadata: opts?.metadata,
            content: opts?.content,
            type: 'checkbox_list_item',
          },
        },
        source,
      ),
  )

  const patch = useStableCallback(
    (
      blockId: BlockId,
      opts: {
        checked?: boolean
        content?: InlineNodeJsonInput[]
        metadata?: { value: CBM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.blocks.commands.patch(
        {
          blockId,
          spec: {
            checked: opts?.checked,
            content: opts?.content,
            metadata: opts?.metadata,
            type: 'checkbox_list_item',
          },
        },
        source,
      ),
  )

  const isEmpty = useStableCallback((blockId: BlockId): boolean => {
    const emptiness = editor.blocks.tools.isWithEmptyInlineContent(blockId)
    return emptiness === 'empty'
  })

  return {
    insert,
    isEmpty,
    patch,
  }
}

/**
 * Returns whether an IME (or mobile-keyboard) composition session is active.
 *
 * @example
 * ```tsx
 * const isIMEComposing = useIsIMEComposing()
 * ```
 */
export function useIsIMEComposing(): boolean {
  const { editor } = useComposer()
  const subscribe = useStableCallback(
    editor.events.imeComposition.subscribe.bind(editor),
  )
  const getSnapshot = useStableCallback(() =>
    editor.composer.tools.isIMEComposing(),
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns whether the block with allowed inline content is empty.
 *
 * During an IME composition session, the block is not considered empty
 * because the live DOM already has a candidate text, so this hook will return `false`.
 *
 * @example
 * ```tsx
 * const isEmpty = useIsBlockWithInlineContentEmpty(blockId)
 * console.log(isEmpty)
 * ```
 */
export function useIsBlockWithInlineContentEmpty(blockId: BlockId): boolean {
  const { editor } = useComposer()

  const isIMEComposing = useIsIMEComposing()
  const isSelected = useIsSelectedBlock(blockId)

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() => {
    const emptiness = editor.blocks.tools.isWithEmptyInlineContent(blockId)
    return emptiness === 'empty'
  })

  const isEmpty = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  return isEmpty && !(isIMEComposing && isSelected)
}

// --- Inline nodes ─────────────────────────────────────────--------

/** {@link InlineNode}s shared commands and tools return type */
export interface UseInlineNodesReturnType {
  /**
   * Adds a discussion to a text run.
   *
   * Carves `[from, to)` out of a range of {@link DiscussableInlineNode}.
   * Writes discussions in the middle. Cursor / no text spans is a no-op.
   *
   * Pass `blockId`, `nodeId`, `from`, and `to` to target one node and ignore
   * the live selection. Otherwise uses `at` {@link RangeSelection}, or the current range selection it exists.
   *
   * ⚠️ Provided discussion `id` must be unique in the document. ⚠️
   *
   * Returns the isolated and or created {@link InlineNode} ids, or en empty array when nothing was applied.
   *
   * @example
   * ```tsx
   * const { addDiscussion } = useInlineNodes()
   *
   * addDiscussion({ blockId, nodeId, from: 0, to: 5, discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } })
   * addDiscussion({ discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } })
   * addDiscussion({ blockId, nodeId, from: 0, to: 5, discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } }, 'ai-agent')
   * addDiscussion({ at: selection, discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } }, 'ai-agent')
   * ```
   */
  readonly addDiscussion: (
    opts: (
      | {
          blockId: BlockId
          nodeId: NodeId
          from: number
          to: number
        }
      | {
          at?: RangeSelection | null
        }
    ) & {
      /** Discussion to add. */
      discussion: {
        /** Developer-provided discussion id. */
        id: string

        /** Whether the discussion is resolved. */
        resolved?: boolean

        /**
         * Developer-provided additional JSON structured data to store with the discussion.
         * Defaults to `{}`.
         */
        data?: IDD
      }

      /**
       * When `false`, skip pushing to the undo stack.
       * Defaults to `true`.
       */
      pushToHistory?: boolean
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => NodeId[]

  /**
   * Inserts text into the document.
   *
   * Pass `blockId`, `nodeId`, and `offset` to write into one
   * {@link InlineNodeWithEditableText} and ignore the live selection.
   * Otherwise uses `at` {@link Selection}, or the current selection if it exists.
   *
   * The selection path uses the same typing rules as the `insertText` input
   * type when composing from keystrokes. The explicit-offset path writes in
   * place and does not (it will not exit a link, for example).
   *
   * Pass `at` when the live selection is gone (popovers, dialogs, …).
   *
   * ⚠️ Does not run markdown shortcuts or autolink detection. ⚠️
   *
   * Returns a boolean indicating whether the insert command was successful.
   *
   * @example
   * ```tsx
   * const { insertText } = useInlineNodes()
   *
   * insertText({ text: 'Hello' })
   * insertText({ text: '🎉', at: selection })
   * insertText({ blockId, nodeId, offset: 0, text: 'Hello' })
   * insertText({ blockId, nodeId, offset: 5, text: ' world' }, 'ai-agent')
   * ```
   */
  readonly insertText: (
    opts:
      | {
          blockId: BlockId
          nodeId: NodeId
          offset: number
          text: string
        }
      | {
          text: string
          at?: Selection | null
        },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Isolates a text run to its own {@link TextNode}.
   *
   * Carves `[from, to)` out of a text node. Marks are copied onto every piece.
   * Optional `metadata` is written on the isolated middle only (default policy:
   * `'merge'`). Prefix and suffix keep the original metadata.
   *
   * Pass `blockId`, `nodeId`, `from`, and `to` to target one node and ignore
   * the live selection. Otherwise uses `at` {@link RangeSelection}, or the current range selection it exists.
   *
   * A caret, or a range with no text, is a no-op.
   *
   * Returns the isolated node ids, or an empty array when nothing was applied.
   *
   * @example
   * ```tsx
   * const { isolateText } = useInlineNodes()
   *
   * isolateText({ blockId, nodeId, from: 0, to: 5, metadata: { value: { fontColor: 'red' } } })
   * isolateText({ at: selection, metadata: { value: { fontColor: 'red' } } })
   * isolateText({ blockId, nodeId, from: 0, to: 5, metadata: { value: { fontColor: 'red' } } }, 'ai-agent')
   * ```
   */
  readonly isolateText: (
    opts:
      | {
          blockId: BlockId
          nodeId: NodeId
          from: number
          to: number
          metadata?: { value: TNM; policy?: PatchMetadataPolicy }
        }
      | {
          at?: RangeSelection | null
          metadata?: { value: TNM; policy?: PatchMetadataPolicy }
        },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => NodeId[]

  /**
   * Removes an {@link InlineNode} by its block and node IDs.
   *
   * After the node is gone, the block is repaired so it stays a valid typing surface:
   * adjacent text that can join is merged, a line break or mention
   * keeps an empty text node after it for the caret,
   * and leftover empty structure (a lone line break, empty link, empty content)
   * collapses to one unmarked empty {@link TextNode}.
   *
   * Returns a boolean indicating whether the remove command was successful.
   *
   * @example
   * ```tsx
   * const { remove } = useInlineNodes()
   *
   * remove({ blockId, nodeId })
   * remove({ blockId, nodeId }, 'ai-agent')
   * ```
   */
  readonly remove: (
    opts: { blockId: BlockId; nodeId: NodeId },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Reads an {@link InlineNode} from the {@link DocumentState} by its block and node IDs.
   *
   * Returns `null` if the block is missing, has no inline content, or the node is not in that block.
   *
   * @example
   * ```tsx
   * const { read } = useInlineNodes()
   *
   * const node = read({ blockId, nodeId })
   * console.log(node)
   * ```
   */
  readonly read: (opts: {
    blockId: BlockId
    nodeId: NodeId
  }) => InlineNode | null
}

/**
 * Returns {@link InlineNode}s shared commands and tools.
 *
 * @example
 * ```tsx
 * const {
 *  addDiscussion,
 *  insertText,
 *  isolateText,
 *  remove,
 *  read
 * } = useInlineNodes()
 * ```
 */
export function useInlineNodes(): UseInlineNodesReturnType {
  const { editor } = useComposer()

  const addDiscussion = useStableCallback(
    (
      opts: (
        | {
            blockId: BlockId
            nodeId: NodeId
            from: number
            to: number
          }
        | {
            at?: RangeSelection | null
          }
      ) & {
        discussion: {
          id: string
          resolved?: boolean
          data?: IDD
        }
        pushToHistory?: boolean
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.nodes.commands.addDiscussion(opts, source),
  )

  const insertText = useStableCallback(
    (
      opts:
        | {
            blockId: BlockId
            nodeId: NodeId
            offset: number
            text: string
          }
        | {
            text: string
            at?: Selection | null
          },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.nodes.commands.insertText(opts, source),
  )

  const isolateText = useStableCallback(
    (
      opts:
        | {
            blockId: BlockId
            nodeId: NodeId
            from: number
            to: number
            metadata?: { value: TNM; policy?: PatchMetadataPolicy }
          }
        | {
            at?: RangeSelection | null
            metadata?: { value: TNM; policy?: PatchMetadataPolicy }
          },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.nodes.commands.isolateText(opts, source),
  )

  const read = useStableCallback((opts: { blockId: BlockId; nodeId: NodeId }) =>
    editor.nodes.tools.read(opts),
  )

  const remove = useStableCallback(
    (
      opts: { blockId: BlockId; nodeId: NodeId },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.nodes.commands.delete(opts, source),
  )

  return {
    addDiscussion,
    insertText,
    isolateText,
    read,
    remove,
  }
}

/** {@link TextNode}s commands return type */
export interface UseTextsReturnType {
  /**
   * Inserts a {@link TextNode} into a block.
   *
   * Pass `blockId`, `nodeId`, and `offset` to insert at one
   * {@link InlineNodeWithEditableText} and ignore the live selection.
   * Otherwise uses `at` {@link Selection}, or the current selection if it exists.
   *
   * Returns the inserted {@link NodeId} on success, or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useTexts()
   *
   * insert({ text: 'Hello' })
   * insert({ text: 'Hello', at: selection })
   * insert({ text: 'Hello', blockId, nodeId, offset: 0 })
   * insert({ text: 'Hello' }, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      text?: string
      marks?: Partial<Marks>
      metadata?: TNM
    } & (
      | {
          blockId: BlockId
          nodeId: NodeId
          offset: number
        }
      | {
          at?: Selection | null
        }
    ),
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => NodeId | null

  /**
   * Patches a {@link TextNode} in place.
   *
   * Metadata can be patched by providing the `metadata` property.
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * When the live selection sits in the patched node, offsets are clamped to
   * the node's new text length.
   *
   * Returns a boolean indicating whether the patch command was successful.
   *
   * @example
   * ```tsx
   * const { patch } = useTexts()
   *
   * patch({ blockId, nodeId, metadata: { value: { fontColor: 'purple' } } })
   * patch({ blockId, nodeId, text: 'Hello' })
   * patch({ blockId, nodeId }, 'ai-agent')
   * ```
   */
  readonly patch: (
    opts: {
      blockId: BlockId
      nodeId: NodeId
      text?: string
      marks?: Partial<Marks>
      metadata?: { value: TNM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns {@link TextNode}s commands.
 *
 * @example
 * ```tsx
 * const { insert, patch } = useTexts()
 * ```
 */
export function useTexts(): UseTextsReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        text?: string
        marks?: Partial<Marks>
        metadata?: TNM
      } & (
        | {
            blockId: BlockId
            nodeId: NodeId
            offset: number
          }
        | {
            at?: Selection | null
          }
      ),
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => {
      const { text, marks, metadata, ...target } = opts ?? {}
      return editor.nodes.commands.insert(
        {
          ...target,
          spec: {
            type: 'text',
            text,
            marks,
            metadata,
          },
        },
        source,
      )
    },
  )

  const patch = useStableCallback(
    (
      opts: {
        blockId: BlockId
        nodeId: NodeId
        text?: string
        marks?: Partial<Marks>
        metadata?: { value: TNM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.nodes.commands.patch(
        {
          blockId: opts.blockId,
          nodeId: opts.nodeId,
          spec: {
            type: 'text',
            text: opts.text,
            marks: opts.marks,
            metadata: opts.metadata,
          },
        },
        source,
      ),
  )

  return {
    insert,
    patch,
  }
}

/** {@link LinkNode}s commands return type */
export interface UseLinksReturnType {
  /**
   * Inserts a {@link LinkNode} into a block.
   *
   * Pass `blockId`, `nodeId`, and `offset` to insert at one
   * {@link InlineNodeWithEditableText} and ignore the live selection.
   * Otherwise uses `at` {@link Selection}, or the current selection if it exists.
   *
   * Returns the inserted {@link NodeId} on success, or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useLinks()
   *
   * insert({ text: 'Dactylo', url: { href: 'https://example.com', title: '' } })
   * insert({ text: 'Dactylo', url: { href: 'https://example.com', title: '' }, at: selection })
   * insert({ text: 'Dactylo', url: { href: 'https://example.com', title: '' } }, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts: {
      url: {
        href: string
        title: string
      }
      text: string
      marks?: Partial<Marks>
      metadata?: LNM
    } & (
      | {
          blockId: BlockId
          nodeId: NodeId
          offset: number
        }
      | {
          at?: Selection | null
        }
    ),
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => NodeId | null

  /**
   * Patches a {@link LinkNode} in place.
   *
   * Metadata can be patched by providing the `metadata` property.
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * When the live selection sits in the patched node, offsets are clamped to
   * the node's new text length.
   *
   * Returns a boolean indicating whether the patch command was successful.
   *
   * @example
   * ```tsx
   * const { patch } = useLinks()
   *
   * patch({ blockId, nodeId, url: { href: 'https://example.com', title: '' } })
   * patch({ blockId, nodeId, text: 'Dactylo' })
   * patch({ blockId, nodeId }, 'ai-agent')
   * ```
   */
  readonly patch: (
    opts: {
      blockId: BlockId
      nodeId: NodeId
      url?: {
        href: string
        title: string
      }
      text?: string
      marks?: Partial<Marks>
      metadata?: { value: LNM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns {@link LinkNode}s commands.
 *
 * @example
 * ```tsx
 * const { insert, patch } = useLinks()
 * ```
 */
export function useLinks(): UseLinksReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts: {
        url: {
          href: string
          title: string
        }
        text: string
        marks?: Partial<Marks>
        metadata?: LNM
      } & (
        | {
            blockId: BlockId
            nodeId: NodeId
            offset: number
          }
        | {
            at?: Selection | null
          }
      ),
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => {
      const { url, text, marks, metadata, ...target } = opts
      return editor.nodes.commands.insert(
        {
          ...target,
          spec: {
            type: 'link',
            url,
            text,
            marks,
            metadata,
          },
        },
        source,
      )
    },
  )

  const patch = useStableCallback(
    (
      opts: {
        blockId: BlockId
        nodeId: NodeId
        url?: {
          href: string
          title: string
        }
        text?: string
        marks?: Partial<Marks>
        metadata?: { value: LNM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.nodes.commands.patch(
        {
          blockId: opts.blockId,
          nodeId: opts.nodeId,
          spec: {
            type: 'link',
            url: opts.url,
            text: opts.text,
            marks: opts.marks,
            metadata: opts.metadata,
          },
        },
        source,
      ),
  )

  return {
    insert,
    patch,
  }
}

/** {@link MentionNode}s commands return type */
export interface UseMentionsReturnType {
  /**
   * Inserts a {@link MentionNode} into a block.
   *
   * Pass `blockId`, `nodeId`, and `offset` to insert at one
   * {@link InlineNodeWithEditableText} and ignore the live selection.
   * Otherwise uses `at` {@link Selection}, or the current selection if it exists.
   *
   * After a mention, an empty unmarked {@link TextNode} is
   * inserted when the next sibling is not already editable text, so the caret
   * still has a typing surface.
   *
   * Returns the inserted {@link NodeId} on success, or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useMentions()
   *
   * insert({ entity: { id: 'jane', data: { name: 'Jane' } } })
   * insert({ entity: { id: 'jane', data: { name: 'Jane' } }, at: selection })
   * insert({ entity: { id: 'jane', data: { name: 'Jane' } } }, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts: {
      entity: {
        id: string
        data: MNED
      }
      metadata?: MNM
    } & (
      | {
          blockId: BlockId
          nodeId: NodeId
          offset: number
        }
      | {
          at?: Selection | null
        }
    ),
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => NodeId | null

  /**
   * Patches a {@link MentionNode} in place.
   *
   * Metadata can be patched by providing the `metadata` property.
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * Returns a boolean indicating whether the patch command was successful.
   *
   * @example
   * ```tsx
   * const { patch } = useMentions()
   *
   * patch({ blockId, nodeId, entity: { id: 'jane', data: { name: 'Jane' } } })
   * patch({ blockId, nodeId, metadata: { value: { role: 'editor' } } })
   * patch({ blockId, nodeId }, 'ai-agent')
   * ```
   */
  readonly patch: (
    opts: {
      blockId: BlockId
      nodeId: NodeId
      entity?: {
        id: string
        data: MNED
      }
      metadata?: { value: MNM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns {@link MentionNode}s commands.
 *
 * @example
 * ```tsx
 * const { insert, patch } = useMentions()
 * ```
 */
export function useMentions(): UseMentionsReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts: {
        entity: {
          id: string
          data: MNED
        }
        metadata?: MNM
      } & (
        | {
            blockId: BlockId
            nodeId: NodeId
            offset: number
          }
        | {
            at?: Selection | null
          }
      ),
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => {
      const { entity, metadata, ...target } = opts
      return editor.nodes.commands.insert(
        {
          ...target,
          spec: {
            type: 'mention',
            entity,
            metadata,
          },
        },
        source,
      )
    },
  )

  const patch = useStableCallback(
    (
      opts: {
        blockId: BlockId
        nodeId: NodeId
        entity?: {
          id: string
          data: MNED
        }
        metadata?: { value: MNM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.nodes.commands.patch(
        {
          blockId: opts.blockId,
          nodeId: opts.nodeId,
          spec: {
            type: 'mention',
            entity: opts.entity,
            metadata: opts.metadata,
          },
        },
        source,
      ),
  )

  return {
    insert,
    patch,
  }
}

/** {@link LineBreakNode}s commands return type */
export interface UseLineBreaksReturnType {
  /**
   * Inserts a {@link LineBreakNode} into a block.
   *
   * Pass `blockId`, `nodeId`, and `offset` to insert at one
   * {@link InlineNodeWithEditableText} and ignore the live selection.
   * Otherwise uses `at` {@link Selection}, or the current selection if it exists.
   *
   * After a line break, an empty unmarked {@link TextNode} is
   * inserted when the next sibling is not already editable text, so the caret
   * still has a typing surface.
   *
   * Returns the inserted {@link NodeId} on success, or `null` if no ops were applied.
   *
   * @example
   * ```tsx
   * const { insert } = useLineBreaks()
   *
   * insert()
   * insert({ at: selection })
   * insert({}, 'ai-agent')
   * ```
   */
  readonly insert: (
    opts?: {
      metadata?: LBNM
    } & (
      | {
          blockId: BlockId
          nodeId: NodeId
          offset: number
        }
      | {
          at?: Selection | null
        }
    ),
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => NodeId | null

  /**
   * Patches a {@link LineBreakNode} in place.
   *
   * Metadata can be patched by providing the `metadata` property.
   * By default metadata are replaced with the provided ones.
   * Set the `policy` property to `'merge'` to merge the existing metadata with the provided ones.
   *
   * Returns a boolean indicating whether the patch command was successful.
   *
   * @example
   * ```tsx
   * const { patch } = useLineBreaks()
   *
   * patch({ blockId, nodeId, metadata: { value: { kind: 'soft' } } })
   * patch({ blockId, nodeId }, 'ai-agent')
   * ```
   */
  readonly patch: (
    opts: {
      blockId: BlockId
      nodeId: NodeId
      metadata?: { value: LBNM; policy?: PatchMetadataPolicy }
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns {@link LineBreakNode}s commands.
 *
 * @example
 * ```tsx
 * const { insert, patch } = useLineBreaks()
 * ```
 */
export function useLineBreaks(): UseLineBreaksReturnType {
  const { editor } = useComposer()

  const insert = useStableCallback(
    (
      opts?: {
        metadata?: LBNM
      } & (
        | {
            blockId: BlockId
            nodeId: NodeId
            offset: number
          }
        | {
            at?: Selection | null
          }
      ),
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => {
      const { metadata, ...target } = opts ?? {}
      return editor.nodes.commands.insert(
        {
          ...target,
          spec: {
            type: 'line_break',
            metadata,
          },
        },
        source,
      )
    },
  )

  const patch = useStableCallback(
    (
      opts: {
        blockId: BlockId
        nodeId: NodeId
        metadata?: { value: LBNM; policy?: PatchMetadataPolicy }
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) =>
      editor.nodes.commands.patch(
        {
          blockId: opts.blockId,
          nodeId: opts.nodeId,
          spec: {
            type: 'line_break',
            metadata: opts.metadata,
          },
        },
        source,
      ),
  )

  return {
    insert,
    patch,
  }
}

/**
 * Returns whether a mention is currently being buffered.
 *
 * @example
 * ```tsx
 * const isBuffering = useIsMentionBuffering()
 * console.log(isBuffering)
 * ```
 */
export function useIsMentionBuffering(): boolean {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.mentions.tools.isBuffering(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the buffered text for the mention currently being buffered.
 *
 * @example
 * ```tsx
 * const bufferedText = useMentionBufferedText()
 * console.log(bufferedText)
 * ```
 */
export function useMentionBufferedText(): string | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.mentions.tools.getBufferedText(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the {@link InlineBufferPointer} for the mention currently being buffered.
 *
 * @example
 * ```tsx
 * const pointer = useMentionBuffer()
 * console.log(pointer)
 * ```
 */
export function useMentionPointer(): InlineBufferPointer | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.mentions.tools.getPointer(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Mention tools and commands return type. */
export interface UseMentionReturnType {
  /**
   * Returns whether a mention is currently being buffered.
   *
   * @example
   * ```tsx
   * const { isBuffering } = useMention()
   * console.log(isBuffering)
   * ```
   */
  readonly isBuffering: boolean

  /**
   * Returns the buffered text for the mention currently being buffered.
   *
   * @example
   * ```tsx
   * const { bufferedText } = useMention()
   * console.log(bufferedText)
   * ```
   */
  readonly bufferedText: string | null

  /**
   * Confirms the current mention buffer by inserting the mention into the document.
   *
   * Returns a boolean indicating whether the confirm command was successful.
   *
   * @example
   * ```tsx
   * const { confirm } = useMention()
   *
   * confirm({ entity: { id: 'user-123', data: { email: 'john@doe.dev', fullName: 'John Doe' } } })
   * confirm({ entity: { id: 'user-123', }, 'ai-agent')
   * ```
   */
  readonly confirm: (
    opts: {
      entity: {
        /**
         * Developer-provided ID referencing the mention's entity in the code.
         * 👉🏻 For example it can reference a user id, a team id, a page id, …
         */
        id: string

        /** Developer-provided additional JSON structured data. */
        data: MNED
      }
      metadata?: MNM
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Dismisses the current mention buffer by cancelling the inline buffer
   * Returns a boolean indicating whether the dismiss command was successful.
   *
   * @example
   * ```tsx
   * const { dismiss } = useMention()
   *
   * dismiss()
   * ```
   */
  readonly dismiss: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns the anchor HTMLSpanElement for the mention currently being buffered.
   *
   * @example
   * ```tsx
   * const { anchor } = useMention()
   * console.log(anchor)
   * ```
   */
  readonly anchor: HTMLSpanElement | null
}
/**
 * Returns whether a mention is currently being buffered.
 *
 * @example
 * ```tsx
 * const {
 *   isBuffering,
 *   bufferedText,
 *   confirm,
 *   dismiss,
 *   anchor
 * } = useMention()
 * ```
 */
export function useMention(): UseMentionReturnType {
  const { editor } = useComposer()
  const anchor = useInlineQueryAnchorElement()

  const isBuffering = useIsMentionBuffering()
  const bufferedText = useMentionBufferedText()

  const confirm = useStableCallback(
    (
      opts: { entity: { id: string; data: MNED }; metadata?: MNM },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.mentions.commands.confirm(opts, source),
  )

  const dismiss = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.mentions.commands.dismiss(source),
  )

  return {
    anchor,
    bufferedText,
    confirm,
    dismiss,
    isBuffering,
  }
}

/**
 * Returns whether a command trigger is currently being buffered.
 *
 * @example
 * ```tsx
 * const isBuffering = useIsCommandTriggerBuffering()
 * console.log(isBuffering)
 * ```
 */
export function useIsCommandTriggerBuffering(): boolean {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.commandTrigger.tools.isBuffering(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the buffered text for the command trigger currently being buffered.
 *
 * @example
 * ```tsx
 * const bufferedText = useCommandTriggerBufferedText()
 * console.log(bufferedText)
 * ```
 */
export function useCommandTriggerBufferedText(): string | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.commandTrigger.tools.getBufferedText(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the {@link InlineBufferPointer} for the command trigger currently being buffered.
 *
 * @example
 * ```tsx
 * const pointer = useCommandTriggerPointer()
 * console.log(pointer)
 * ```
 */
export function useCommandTriggerPointer(): InlineBufferPointer | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.commandTrigger.tools.getPointer(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Command trigger tools and commands return type. */
export interface UseCommandTriggerReturnType {
  /**
   * Returns whether a command trigger is currently being buffered.
   *
   * @example
   * ```tsx
   * const { isBuffering } = useCommandTrigger()
   * console.log(isBuffering)
   * ```
   */
  readonly isBuffering: boolean

  /**
   * Returns the buffered text for the command trigger currently being buffered.
   *
   * @example
   * ```tsx
   * const { bufferedText } = useCommandTrigger()
   * console.log(bufferedText)
   * ```
   */
  readonly bufferedText: string | null

  /**
   * Confirms the current command trigger buffer by inserting the command into the document.
   * Replaces the opener character and the query text with the given command.
   *
   * Returns a boolean indicating whether the confirm command was successful.
   *
   * @example
   * ```tsx
   * const { confirm } = useCommandTrigger()
   *
   * confirm()
   * confirm('ai-agent')
   * ```
   */
  readonly confirm: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Dismisses the current command trigger buffer by cancelling the inline buffer
   * Returns a boolean indicating whether the dismiss command was successful.
   *
   * @example
   * ```tsx
   * const { dismiss } = useCommandTrigger()
   *
   * dismiss()
   * dismiss('ai-agent')
   * ```
   */
  readonly dismiss: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Returns the anchor HTMLSpanElement for the command trigger currently being buffered.
   *
   * @example
   * ```tsx
   * const { anchor } = useCommandTrigger()
   * console.log(anchor)
   * ```
   */
  readonly anchor: HTMLSpanElement | null
}

/**
 * Returns whether a command trigger is currently being buffered.
 *
 * @example
 * ```tsx
 * const {
 *   isBuffering,
 *   bufferedText,
 *   confirm,
 *   dismiss,
 *   anchor
 * } = useCommandTrigger()
 * ```
 */
export function useCommandTrigger(): UseCommandTriggerReturnType {
  const { editor } = useComposer()
  const anchor = useInlineQueryAnchorElement()

  const isBuffering = useIsCommandTriggerBuffering()
  const bufferedText = useCommandTriggerBufferedText()

  const confirm = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.commandTrigger.commands.confirm(source),
  )

  const dismiss = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.commandTrigger.commands.dismiss(source),
  )

  return {
    anchor,
    bufferedText,
    confirm,
    dismiss,
    isBuffering,
  }
}

/**
 * Returns whether an emojis trigger is currently being buffered.
 *
 * @example
 * ```tsx
 * const isBuffering = useIsEmojisTriggerBuffering()
 * console.log(isBuffering)
 * ```
 */
export function useIsEmojisTriggerBuffering(): boolean {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.emojisTrigger.tools.isBuffering(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the buffered text for the emojis trigger currently being buffered.
 *
 * @example
 * ```tsx
 * const bufferedText = useEmojisTriggerBufferedText()
 * console.log(bufferedText)
 * ```
 */

export function useEmojisTriggerBufferedText(): string | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.emojisTrigger.tools.getBufferedText(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the {@link InlineBufferPointer} for the emojis trigger currently being buffered.
 *
 * @example
 * ```tsx
 * const pointer = useEmojisTriggerPointer()
 * console.log(pointer)
 * ```
 */
export function useEmojisTriggerPointer(): InlineBufferPointer | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.emojisTrigger.tools.getPointer(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Emojis trigger tools and commands return type. */
export interface UseEmojisTriggerReturnType {
  /**
   * Returns whether an emojis trigger is currently being buffered.
   *
   * @example
   * ```tsx
   * const { isBuffering } = useEmojisTrigger()
   * console.log(isBuffering)
   * ```
   */
  readonly isBuffering: boolean

  /**
   * Returns the buffered text for the emojis trigger currently being buffered.
   *
   * @example
   * ```tsx
   * const { bufferedText } = useEmojisTrigger()
   * console.log(bufferedText)
   * ```
   */
  readonly bufferedText: string | null

  /**
   * Returns the anchor HTMLSpanElement for the emojis trigger currently being buffered.
   *
   * @example
   * ```tsx
   * const { anchor } = useEmojisTrigger()
   * console.log(anchor)
   * ```
   */
  readonly anchor: HTMLSpanElement | null

  /**
   * Confirms the current emojis trigger buffer by inserting the emoji into the document.
   * Replaces the opener character and the query text with the given emoji.
   *
   * Returns a boolean indicating whether the confirm command was successful.
   *
   * @example
   * ```tsx
   * const { confirm } = useEmojisTrigger()
   *
   * confirm('🎉')
   * confirm('🎉', 'ai-agent')
   * ```
   */
  readonly confirm: (
    emoji: string,
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Dismisses the current emojis trigger buffer by cancelling the inline buffer
   * Returns a boolean indicating whether the dismiss command was successful.
   *
   * @example
   * ```tsx
   * const { dismiss } = useEmojisTrigger()
   *
   * dismiss()
   * dismiss('ai-agent')
   * ```
   */
  readonly dismiss: (
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns tools and commands to interact with the emojis trigger ({@link InlineBuffer}).
 *
 * @example
 * ```tsx
 * const {
 *   isBuffering,
 *   bufferedText,
 *   confirm,
 *   dismiss,
 *   anchor
 * } = useEmojisTrigger()
 * ```
 */
export function useEmojisTrigger(): UseEmojisTriggerReturnType {
  const { editor } = useComposer()
  const anchor = useInlineQueryAnchorElement()

  const isBuffering = useIsEmojisTriggerBuffering()
  const bufferedText = useEmojisTriggerBufferedText()

  const confirm = useStableCallback(
    (emoji: string, source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.emojisTrigger.commands.confirm(emoji, source),
  )

  const dismiss = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.emojisTrigger.commands.dismiss(source),
  )

  return {
    anchor,
    bufferedText,
    confirm,
    dismiss,
    isBuffering,
  }
}

/** Inline discussions tools and commands return type. */
export interface UseInlineDiscussionsReturnType {
  /**
   * Lists discussions from the {@link DocumentState}.
   *
   * Returns JSON {@link DiscussionWithContext} snapshots in document order
   * of first appearance. Dates are ISO strings.
   *
   * Mentions contribute `''` unless `resolveMentionsText` is provided.
   * That callback is invoked at most once with the distinct entity ids
   * that appear on listed discussion runs.
   *
   * @example
   * ```tsx
   * const { list } = useInlineDiscussions()
   *
   * // list all discussions
   * const discussions = list()
   *
   * // List only unresolved discussions
   * const unresolved = list({
   *   query: { unresolved: true },
   * })
   *
   * // List only unresolved discussions and resolve mentions text
   * const unresolved = list({
   *   query: { unresolved: true },
   *   resolveMentionsText: (entityIds) => {
   *     return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
   *   },
   * })
   * ```
   */
  readonly list: () => DiscussionWithContext[]

  /**
   * Reads one discussion from the {@link DocumentState} by id.
   * Returns `null` if that discussion is not in the document.
   *
   * Mentions contribute `''` unless `resolveMentionsText` is provided.
   * That callback is invoked at most once with the distinct entity ids
   * that appear on this discussion's anchors.
   *
   * @example
   * ```tsx
   * const { read } = useInlineDiscussions()
   *
   * // read a discussion by id
   * const discussion = read(discussionId)
   *
   * // read a discussion by id and resolve mentions text
   * const discussion = read(discussionId, {
   *   resolveMentionsText: (entityIds) => {
   *     return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
   *   },
   * })
   * ```
   */
  readonly read: (id: string) => DiscussionWithContext | null

  /**
   * Patches a discussion by id across every inline node that currently carries it.
   *
   * `id` is the target and cannot be changed.
   *
   * Optional `resolved` and `data` replace those fields when provided.
   * Omitted fields keep their current values.
   * `data` is replaced entirely (not merged) when provided.
   *
   * Returns `true` when at least one node was updated, `false` when the discussion
   * is missing, the values are unchanged, or the editor is not editable.
   *
   * @example
   * ```tsx
   * const { patch } = useInlineDiscussions()
   *
   * // resolve a discussion by id
   * patch({ id: 'thread-1', resolved: true })
   *
   * // replace discussion data
   * patch({ id: 'thread-1', data: { pending: false } })
   *
   * // push to the undo stack
   * patch({
   *   id: 'thread-1',
   *   resolved: true,
   *   pushToHistory: true,
   * })
   * ```
   */
  readonly patch: (
    opts: {
      /** Discussion id to patch. Cannot be changed. */
      id: string

      /** When set, replaces `resolved` on every matching discussion. */
      resolved?: boolean

      /** When set, replaces `data` on every matching discussion. */
      data?: IDD

      /**
       * When `true`, push to the undo stack.
       * Defaults to `false`.
       */
      pushToHistory?: boolean
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean

  /**
   * Removes a discussion by id from every inline node that currently carries it.
   *
   * Adjacent text nodes that then share marks and remaining discussions are
   * coalesced into one node (the leftmost id is kept).
   * {@link LinkNode} and {@link MentionNode} are not merged.
   *
   * Returns `true` when at least one node was updated, `false` when the discussion
   * is missing or the editor is not editable.
   *
   * @example
   * ```tsx
   * const { remove } = useInlineDiscussions()
   *
   * // strip a discussion
   * remove({ id: 'thread-1' })
   *
   * // push to the undo stack
   * remove({ id: 'thread-1', pushToHistory: true })
   * ```
   */
  readonly remove: (
    opts: {
      /** Discussion id to remove. Cannot be changed. */
      id: string

      /**
       * When `true`, push to the undo stack.
       * Defaults to `false`.
       */
      pushToHistory?: boolean
    },
    source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
  ) => boolean
}

/**
 * Returns {@link DiscussableInlineNode}s shared commands and tools.
 *
 * @example
 * ```tsx
 * const { list, read, patch, remove } = useInlineDiscussions()
 * ```
 */
export function useInlineDiscussions(): UseInlineDiscussionsReturnType {
  const { editor } = useComposer()

  const patch = useStableCallback(
    (
      opts: {
        id: string
        resolved?: boolean
        data?: IDD
        pushToHistory?: boolean
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.discussions.commands.patch(opts, source),
  )

  const remove = useStableCallback(
    (
      opts: {
        id: string
        pushToHistory?: boolean
      },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.discussions.commands.remove(opts, source),
  )

  const list = useStableCallback(
    (opts?: {
      query?: {
        unresolved?: boolean
      }
      resolveMentionsText?: ResolveMentionsTextCallback
    }) => editor.discussions.tools.list(opts),
  )

  const read = useStableCallback(
    (
      id: string,
      opts?: {
        resolveMentionsText?: ResolveMentionsTextCallback
      },
    ) => editor.discussions.tools.read(id, opts),
  )

  return { list, patch, read, remove }
}

/**
 * Returns unresolved discussions.
 *
 * @example
 * ```tsx
 * const unresolvedDiscussions = useUnresolvedDiscussions()
 * console.log(unresolvedDiscussions)
 *
 * const unresolvedDiscussions = useUnresolvedDiscussions({ resolveMentionsText: (entityIds) => {
 *   return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
 * } })
 * console.log(unresolvedDiscussions)
 * ```
 */
export function useUnresolvedDiscussions(opts?: {
  resolveMentionsText?: ResolveMentionsTextCallback
}): DiscussionWithContext[] {
  const { editor } = useComposer()

  return useDocumentStateQueryStore(
    () =>
      editor.discussions.tools.list({
        query: { unresolved: true },
        resolveMentionsText: opts?.resolveMentionsText,
      }),
    shallow,
  )
}

/**
 * Returns discussions.
 *
 * @example
 * ```tsx
 * const discussions = useDiscussions()
 * console.log(discussions)
 *
 * const discussions = useDiscussions({ resolveMentionsText: (entityIds) => {
 *   return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
 * } })
 * console.log(discussions)
 * ```
 */
export function useDiscussions(opts?: {
  resolveMentionsText?: ResolveMentionsTextCallback
}): DiscussionWithContext[] {
  const { editor } = useComposer()

  return useDocumentStateQueryStore(
    () => editor.discussions.tools.list(opts),
    shallow,
  )
}

/**
 * Returns a discussion by id.
 *
 * @example
 * ```tsx
 * const discussion = useDiscussion('discussion-1')
 * console.log(discussion)
 *
 * const discussion = useDiscussion('discussion-1', { resolveMentionsText: (entityIds) => {
 *   return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
 * } })
 * console.log(discussion)
 * ```
 */
export function useDiscussion(
  id: string,
  opts?: {
    resolveMentionsText?: ResolveMentionsTextCallback
  },
): DiscussionWithContext | null {
  const { editor } = useComposer()

  return useDocumentStateQueryStore(
    () => editor.discussions.tools.read(id, opts),
    shallow,
  )
}

// --- History ------─────────────────────────────────────────-------

/** History tools and commands return type. */
export interface UseHistoryReturnType {
  /**
   * Whether at least one undo entry is available.
   *
   * @example
   * ```tsx
   * const { canUndo } = useHistory()
   * console.log(canUndo)
   * ```
   */
  readonly canUndo: boolean

  /**
   * Whether at least one redo entry is available.
   *
   * @example
   * ```tsx
   * const { canRedo } = useHistory()
   * console.log(canRedo)
   * ```
   */
  readonly canRedo: boolean

  /**
   * Clears the undo and redo stacks.
   *
   * @example
   * ```tsx
   * const { clear } = useHistory()
   * clear()
   * ```
   */
  readonly clear: () => void

  /**
   * Applies the newest undo entry.
   *
   * @example
   * ```tsx
   * const { undo } = useHistory()
   * undo()
   * ```
   */
  readonly undo: () => void

  /**
   * Applies the newest redo entry.
   *
   * @example
   * ```tsx
   * const { redo } = useHistory()
   * redo()
   * ```
   */
  readonly redo: () => void
}

/**
 * Returns history tools and commands.
 *
 * @example
 * ```tsx
 * const { canUndo, canRedo, undo, redo, clear } = useHistory()
 * ```
 */
export function useHistory(): UseHistoryReturnType {
  const { editor } = useComposer()

  const undo = useStableCallback(() => editor.history.commands.undo())
  const redo = useStableCallback(() => editor.history.commands.redo())
  const clear = useStableCallback(() => editor.history.commands.clear())

  const subscribe = useStableCallback(
    editor.events.history.subscribe.bind(editor),
  )

  const getSnapshotCanUndo = useStableCallback(() =>
    editor.history.tools.canUndo(),
  )
  const getSnapshotCanRedo = useStableCallback(() =>
    editor.history.tools.canRedo(),
  )

  const canUndo = useSyncExternalStore(
    subscribe,
    getSnapshotCanUndo,
    getSnapshotCanUndo,
  )
  const canRedo = useSyncExternalStore(
    subscribe,
    getSnapshotCanRedo,
    getSnapshotCanRedo,
  )

  return { canRedo, canUndo, clear, redo, undo }
}

/**
 * Run a callback when an `undo` transaction was applied.
 *
 * @example
 * ```tsx
 * useOnUndoCallback(() => {
 *   console.log('undo was applied')
 * })
 * ```
 */
export function useOnUndoCallback(callback: () => void) {
  const { editor } = useComposer()
  const stableCallback = useStableCallback(callback)

  useEffect(
    () =>
      editor.events.transactionDidApply.subscribe(
        (transaction: Transaction) => {
          if (transaction.policy?.source === 'undo') {
            stableCallback()
          }
        },
      ),
    [editor, stableCallback],
  )
}

/**
 * Run a callback when a `redo` transaction was applied.
 *
 * @example
 * ```tsx
 * useOnRedoCallback(() => {
 *   console.log('redo was applied')
 * })
 * ```
 */
export function useOnRedoCallback(callback: () => void) {
  const { editor } = useComposer()
  const stableCallback = useStableCallback(callback)

  useEffect(
    () =>
      editor.events.transactionDidApply.subscribe(
        (transaction: Transaction) => {
          if (transaction.policy?.source === 'redo') {
            stableCallback()
          }
        },
      ),
    [editor, stableCallback],
  )
}

// --- Editable ------─────────────────────────────────────────------

/**
 * Provider and consumer for `<Composer.Editable />`.
 *
 * @private
 */
export const {
  Provider: ComposerEditableProvider,
  useContext: useComposerEditable,
} = createSafeContext<ComposerEditableContext>({
  errorMsg: `\`<${COMPOSER_EDITABLE_NAME} />\` is missing. Did you forget to wrap your component within it?`,
})

/**
 * Binds `<Composer.Editable />` to {@link Dactylo} selection and events.
 *  - DOM → model: `pointerup` on the editable element + `selectionchange` events.
 *  - Model → DOM: paint caret/range from layout effect (microtask, cancelable).
 *
 * Focus is four events, in this order on a click:
 *  1. `pointerdown` → remember this is a click (runs before focus/focusout).
 *  2. `focusout` → blur the model only if focus left composer surrounding shell.
 *     Toolbar / sidebar clicks start `pointerdown` inside the root, so we keep
 *     the range even when `relatedTarget` is a portaled control.
 *  3. `focus` → Tab onto the outer editable plants a caret at document end.
 *     A click must not: that caret would flash the trailing empty block, then
 *     `pointerup` would move it to the click.
 *  4. `pointerup` → drop the click flag. Sync the DOM caret only if the
 *     gesture started in the editable (not the toolbar).
 *
 * Paint focusing a nested block re-enters `focus`. Keep the existing
 * model selection (isolate, marks, toolbar `at`, …).
 *
 * Mount once on `<Composer.Editable />`, do not mount per block.
 *
 * @private
 */
export function useEditable() {
  const editableRef = useRef<HTMLDivElement>(null)
  const pointerSelectingRef = useRef(false)

  /** Where the active `pointerdown` landed: editable, composer surrounding shell, or outside. */
  const pointerDownAtRef = useRef<'composer' | 'editable' | 'outside'>(
    'outside',
  )

  const { link } = useEditorConfig()
  const { editor } = useComposer()

  const canEdit = useCanEdit()
  const docStatus = useDocumentStatus()
  const focused = useIsFocused()

  const cursorSelection = useCursorSelection()
  const rangeSelection = useRangeSelection()

  const { focus, blur } = useFocus()
  const { sendInput, sendKeydown } = useComposerInput()

  const isReady = docStatus === 'ready'

  /**
   * `beforeinput` event handler used to capture the following input types:
   *  - `insertLineBreak` (`shift+Enter` → soft break)
   *  - `insertParagraph` (`Enter` → hard break)
   *  - `deleteContentBackward` (`Backspace` → delete char for cursor selection or  range of chars for range selection)
   *  - `deleteContentForward` (`Delete` → delete next char for cursor selection or range of chars for range selection)
   *  - `insertText` (`Typing` → insert text)
   *
   * `input` event fires too late for how {@link Dactylo} works.
   * The `sendInput` command treats the `InputEvent` as a user-intent and then calls
   * `event.preventDefault()` for the cases it owns.
   *
   * That only works because `beforeinput` event runs before the browser mutates the `contentEditable` DOM.
   * The model {@link DocumentState} stays the source of truth, and the caret is written back afterwards.
   *
   * `input` event runs after the DOM mutation. So we cannot cancel it properly. The browser would have already
   * inserted the character, or a line break, and we would be reconciling DIRTY DOM instead of applying the intent
   * to the document.
   *
   * `beforeinput` event is also used for IME and mobile keyboard edits reporting to "what is being inserted?"
   * before the DOM changes.
   */
  const onBeforeInput = useStableCallback((event: InputEvent) => {
    sendInput(event)
  })

  const onKeydown = useStableCallback((event: KeyboardEvent) => {
    if (pointerDownAtRef.current === 'composer') {
      pointerDownAtRef.current = 'editable'
    }

    sendKeydown(event)
  })

  /**
   * Tab onto the outer editable: plant a caret at document end.
   * Skip when a click is in flight (`pointerdown`) because `pointerup` will sync the caret.
   * And when paint focused a nested block (`target !== currentTarget`).
   */
  const onFocus = useStableCallback((event: FocusEvent) => {
    if (editor.selection.tools.isFocused()) {
      return
    }

    if (pointerSelectingRef.current) {
      return
    }

    if (event.target !== event.currentTarget) {
      return
    }

    focus()
  })

  /**
   * Drop the model selection only when focus left the composer (not another
   * block, not toolbar / sidebar, not a portaled menu).
   * A surrounding shell click often focuses a control whose `relatedTarget` is a portal,
   * so `pointerdown` inside the root or a popup wins over `relatedTarget`.
   */
  const onFocusOut = useStableCallback((event: FocusEvent) => {
    const current = event.currentTarget

    if (!(current instanceof HTMLElement)) {
      return
    }

    if (pointerDownAtRef.current !== 'outside') {
      return
    }

    const next = event.relatedTarget
    if (next instanceof Node && current.contains(next)) {
      return
    }

    const root = current.closest(`[${ROOT_ATTR_NAME}]`)
    if (next instanceof Node && root?.contains(next)) {
      return
    }

    if (isPortaledPopupTarget(next)) {
      return
    }

    blur()
  })

  /**
   * Model selection is source of truth.
   *
   * After a portaled menu closes, DOM focus often lands on `body` or a leftover guard.
   *
   * Paint again unless a typing field (inputs, textareas, …) holds focus,
   * or focus is moving into one: `activeElement` is `body` for a tick, and painting then steals the field.
   */
  const onDocumentFocusInOrOut = useStableCallback((event: FocusEvent) => {
    if (!editor.selection.tools.isFocused()) {
      return
    }

    const editable = editableRef.current
    const active = document.activeElement
    if (editable && active instanceof Node && editable.contains(active)) {
      return
    }

    if (!shouldReclaimCaretOnFocusEvent(active, event.relatedTarget)) {
      return
    }

    const { selection } = editor.getContext()
    if (isCursorSelection(selection)) {
      editor.dom.commands.paintCaret()
    } else if (isRangeSelection(selection)) {
      editor.dom.commands.paintRange()
    }

    if (pointerDownAtRef.current === 'composer') {
      pointerDownAtRef.current = 'editable'
    }
  })

  /**
   * Marks the coming `focus` / `focusout` as a click, not Tab / a real leave.
   * Remembers whether the gesture started in the editable, composer chrome
   * (toolbar, sidebar), or outside.
   *
   * Do not `preventDefault` here. Canceling `pointerdown` suppresses the
   * compatibility `click` that menus and popovers need to open.
   * Focus is blocked on `mousedown` instead.
   */
  const onPointerDown = useStableCallback((event: PointerEvent) => {
    pointerSelectingRef.current = true

    const { target } = event
    const editable = editableRef.current
    if (!(target instanceof Node) || !editable) {
      pointerDownAtRef.current = 'outside'
      return
    }

    if (editable.contains(target)) {
      pointerDownAtRef.current = 'editable'
      return
    }

    const root = editable.closest(`[${ROOT_ATTR_NAME}]`)
    pointerDownAtRef.current =
      root?.contains(target) || isPortaledPopupTarget(target)
        ? 'composer'
        : 'outside'
  })

  /**
   * Clears the click flag, except a composer-chrome press: keep `'composer'`
   * through the following `focusout` (portaled menu teardown) so we do not blur the model.
   * Keydown or the next `pointerdown` ends the gesture.
   * Sync the DOM caret only when the gesture started in the editable.
   */
  const onPointerUp = useStableCallback((event: PointerEvent) => {
    const startedInEditable = pointerDownAtRef.current === 'editable'
    pointerSelectingRef.current = false
    if (pointerDownAtRef.current !== 'composer') {
      pointerDownAtRef.current = 'outside'
    }

    if (event.defaultPrevented || !startedInEditable) {
      return
    }

    editor.dom.commands.syncSelection()
  })

  /**
   * Safari applies focus on `mousedown`, not `pointerdown`.
   * Cancel default on surrounding shell that is not a typing target
   * so toolbar buttons keep the  editable's caret and native range highlight.
   * Sidebar inputs still focus.
   */
  const onMouseDown = useStableCallback((event: MouseEvent) => {
    if (
      pointerDownAtRef.current === 'composer' &&
      !isTypingTarget(event.target)
    ) {
      event.preventDefault()
    }
  })

  const onSelectionChange = useStableCallback(() => {
    /** A toolbar click must not collapse a range into a caret. */
    if (pointerDownAtRef.current === 'composer') {
      return
    }

    editor.dom.commands.syncSelection(true)
  })

  const onCompositionStart = useStableCallback(() => {
    editor.composer.commands.setIMEComposing(true)
  })

  const onCompositionUpdate = useStableCallback(() => {
    editor.composer.commands.setIMEComposing(true)
  })

  const onCompositionEnd = useStableCallback(() => {
    editor.composer.commands.setIMEComposing(false)
    editor.dom.commands.syncSelection()
  })

  const onLinkClick = useStableCallback((event: MouseEvent) => {
    if (event.defaultPrevented || !link.openOnClick) {
      return
    }

    const anchor = findLinkAnchorFromEventTarget(event.target)
    if (!anchor) {
      return
    }

    event.preventDefault()
    openLink(anchor)
  })

  /**
   * Attach the orchestrator to the editable element when it is mounted.
   * And adds the event listeners to the editable element.
   */
  useEffect(() => {
    const editable = editableRef.current
    if (!editable || !canEdit) {
      return
    }

    editor.dom.commands.attach(editable)

    /**
     * Listen to global pointer / selection events.
     * Capture so surrounding shell `preventDefault` runs before the control takes focus.
     */
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('focusin', onDocumentFocusInOrOut)
    document.addEventListener('focusout', onDocumentFocusInOrOut)

    /**
     * Attach a native DOM event handler for `beforeinput` as React build-in `onBeforeInput`
     * is returning a `TextEvent` as native event instead of an `InputEvent`.
     * We want real Level 2 DOM events.
     */
    editable.addEventListener('beforeinput', onBeforeInput)

    /** Listen to global keydown events. */
    editable.addEventListener('keydown', onKeydown)

    /** Listen to `focus` event on the editable element. */
    editable.addEventListener('focus', onFocus)

    /** Listen to `focusout` event on the editable element. */
    editable.addEventListener('focusout', onFocusOut)

    /** Listen to `compositionstart`, `compositionupdate`, and `compositionend` events on the editable element. */
    editable.addEventListener('compositionstart', onCompositionStart)
    editable.addEventListener('compositionupdate', onCompositionUpdate)
    editable.addEventListener('compositionend', onCompositionEnd)

    /** Listen to link clicks on the editable element. */
    editable.addEventListener('click', onLinkClick)

    return () => {
      editor.dom.commands.detach()

      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('focusin', onDocumentFocusInOrOut)
      document.removeEventListener('focusout', onDocumentFocusInOrOut)

      editable.removeEventListener('beforeinput', onBeforeInput)

      editable.removeEventListener('keydown', onKeydown)

      editable.removeEventListener('focus', onFocus)
      editable.removeEventListener('focusout', onFocusOut)

      editable.removeEventListener('compositionstart', onCompositionStart)
      editable.removeEventListener('compositionupdate', onCompositionUpdate)
      editable.removeEventListener('compositionend', onCompositionEnd)

      editable.removeEventListener('click', onLinkClick)
    }
  }, [
    canEdit,
    editor,
    onBeforeInput,
    onKeydown,
    onFocus,
    onFocusOut,
    onPointerDown,
    onMouseDown,
    onPointerUp,
    onSelectionChange,
    onDocumentFocusInOrOut,
    onCompositionStart,
    onCompositionUpdate,
    onCompositionEnd,
    onLinkClick,
  ])

  /**
   * Paints the native selection from editor context:
   * collapsed caret or range (e.g. shift + arrow keys).
   * The write is queued on a microtask (after this layout effect, before the
   * browser paints).
   * Cleanup cancels it so a stale caret/range is not painted
   * after the selection changes or the editable unmounts.
   */
  useIsomorphicLayoutEffect(() => {
    if (!canEdit) {
      return
    }

    if (!cursorSelection && !rangeSelection) {
      return editor.dom.commands.clearSelection()
    }

    if (cursorSelection !== null) {
      return editor.dom.commands.paintCaret()
    }

    if (rangeSelection !== null) {
      return editor.dom.commands.paintRange()
    }

    return noop
  }, [canEdit, cursorSelection, rangeSelection, editor])

  return { canEdit, editableRef, focused, isReady } as const
}

/**
 * Returns how much of the block is covered by an active range selection.
 * @private
 */
export function useBlockSelectionCoverageTopology(
  blockId: BlockId,
): SelectionCoverageTopology | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.selection.tools.getBlockSelectionCoverageTopology(blockId),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns how much of the inline node is covered by an active range selection.
 * @private
 */
export function useInlineNodeSelectionCoverageTopology(
  nodeId: NodeId,
): SelectionCoverageTopology | null {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.selection.tools.getInlineNodeSelectionCoverageTopology(nodeId),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Wires a block's `contentEditable` surface to {@link Dactylo}.
 * Works only for blocks with inline content.
 *
 * @private
 */
export function useEditableBlock(block: BlockWithInlineContent) {
  const editableId = useId()

  const { editor } = useComposer()

  const canEdit = useCanEdit()

  const withActiveSelection = useIsSelectedBlock(block.id)
  const sct = useBlockSelectionCoverageTopology(block.id)
  const isEmpty = useIsBlockWithInlineContentEmpty(block.id)

  const isActive = canEdit && withActiveSelection

  /**
   * Internally, mutating a block type (lists/or quote blocks → paragraph)
   * remounts components consuming this hook.
   * However, the model caret stays on the same block/offset.
   *
   * So this hook needs to paint the caret/range on mount
   * to ensure the new `[dactylo-block-content]` becomes the editing host
   * only because {@link useEditable} paints only when `cursorSelection` / `rangeSelection` change, so it skips.
   *
   * It allows to avoid some browsers like Safari (Webkit) to leak the the caret
   * on an ancestor host like `[dactylo-editable]`.
   *
   * We're not using subscriptions from {@link useCursorSelection} and {@link useRangeSelection}
   * because we want this side-effect to run on every caret moves.
   *
   * Using `editor.getContext()` is a one-shot read at the moment the effect runs.
   * It allows no extra render nor no second paint on typing.
   */
  useIsomorphicLayoutEffect(() => {
    if (!isActive) {
      return
    }

    const { selection } = editor.getContext()
    if (isCursorSelection(selection) && selection.anchor.blockId === block.id) {
      return editor.dom.commands.paintCaret()
    }

    if (isRangeSelection(selection) && selection.focus.blockId === block.id) {
      return editor.dom.commands.paintRange()
    }

    return noop
  }, [isActive, block.id, editor])

  return {
    canEdit,
    editableId,
    isActive,
    isEmpty,
    sct,
  } as const
}

/**
 * Wires attributes for {@link DiscussableInlineNode}.
 * Works only for inline nodes {@link TextNode}, {@link LinkNode}, and {@link MentionNode}.
 *
 * @private
 */
export function useInlineDiscussionsAttributes(
  discussions: readonly InlineDiscussion[],
) {
  const attributes = useMemo(() => {
    const unresolved = discussions.filter((discussion) => !discussion.resolved)
    if (unresolved.length <= 0) {
      return {}
    }

    const level = discussions.length
    const ids = unresolved.map((discussion) => discussion.id).join(',')

    const id = ids[level - 1]
    if (!id) {
      return {}
    }

    return {
      [DISCUSSABLE_NODE_DISCUSSED_DATA_NAME]: 'true',
      [DISCUSSABLE_NODE_DISCUSSION_UNRESOLVED_DATA_NAME]: 'true',
      [DISCUSSABLE_NODE_DISCUSSION_LEVEL_DATA_NAME]: level.toString(),
      ...(ids.length > 0
        ? { [DISCUSSABLE_NODE_DISCUSSIONS_OVERLAP_IDS_DATA_NAME]: ids }
        : {}),
      [DISCUSSABLE_NODE_DISCUSSION_ID_DATA_NAME]: id,
    }
  }, [discussions])

  return {
    attributes,
  } as const
}

/**
 * Wires an inline node's with editable text surface to {@link Dactylo}.
 * Works only for inline nodes  {@link TextNode}, and {@link LinkNode}.
 *
 * @private
 */
export function useEditableNode(node: InlineNodeWithEditableText) {
  const sct = useInlineNodeSelectionCoverageTopology(node.id)
  const text = useMemo(() => paintTextForDOM(node.text), [node.text])
  const { attributes: discussionsAttributes } = useInlineDiscussionsAttributes(
    node.discussions,
  )

  const attributes = useMemo(
    () => ({
      [EDITABLE_NODE_BOLD_MARK_DATA_NAME]: isMarkEnabled(node.marks, 'bold'),
      [EDITABLE_NODE_CODE_MARK_DATA_NAME]: isMarkEnabled(node.marks, 'code'),
      [EDITABLE_NODE_EMPTY_DATA_NAME]: node.text.length <= 0 ? 'true' : 'false',
      [EDITABLE_NODE_ITALIC_MARK_DATA_NAME]: isMarkEnabled(
        node.marks,
        'italic',
      ),
      [EDITABLE_NODE_STRIKETHROUGH_MARK_DATA_NAME]: isMarkEnabled(
        node.marks,
        'strikethrough',
      ),
      [EDITABLE_NODE_SUBSCRIPT_MARK_DATA_NAME]: isMarkEnabled(
        node.marks,
        'subscript',
      ),
      [EDITABLE_NODE_SUPERSCRIPT_MARK_DATA_NAME]: isMarkEnabled(
        node.marks,
        'superscript',
      ),
      [EDITABLE_NODE_UNDERLINE_MARK_DATA_NAME]: isMarkEnabled(
        node.marks,
        'underline',
      ),
    }),
    [node.marks, node.text.length],
  )

  return {
    attributes: { ...attributes, ...discussionsAttributes },
    sct,
    text,
  } as const
}

// --- Export ---------─────────────────────────────────────────-----

/** Document export tools return type. **/
export interface UseExportReturnType {
  /**
   * Snapshot of the document as {@link DocumentJsonOutput}.
   *
   * @example
   * ```tsx
   * const { toJSON } = useExport()
   * const json = toJSON()
   * localStorage.set('document', JSON.stringify(json))
   *
   * // JSON output:
   * console.log(json)
   *    {
   *      blocks: [
   *        {
   *          content: [
   *            {
   *              createdAt: "2026-12-04T09:53:58.353Z",
   *              marks: {
   *                bold: false,
   *                code: false,
   *                italic: false,
   *                strikethrough: false,
   *                subscript: false,
   *                superscript: false,
   *                underline: false,
   *              },
   *              metadata: {},
   *              text: 'Hello, world!,
   *              type: 'text',
   *              updatedAt: null,
   *            },
   *            …
   *          ],
   *          createdAt: "2026-12-04T09:53:58.353Z",
   *          metadata: {},
   *          type: 'paragraph',
   *          updatedAt: null,
   *        },
   *        …
   *      ],
   *    }
   * ```
   */
  readonly toJSON: () => DocumentJsonOutput

  /**
   * Snapshot of the document as a CommonMark string.
   * Lossy vs `toJSON`: drops ids, metadata, discussions, and mention
   * display text unless `resolveMentionsText` is provided.
   * Marks without a CommonMark form (`underline`, `subscript`, `superscript`)
   * are emitted as HTML tags.
   *
   * Mentions contribute `''` unless `resolveMentionsText` is provided.
   * That callback is invoked at most once with the distinct entity ids
   * that appear in the document.
   *
   * An empty document serializes to `''`.
   *
   * @example
   * ```tsx
   * const { toMarkdown } = useExport()
   * const markdown = toMarkdown()
   *
   * // CommonMark output:
   * console.log(markdown)
   * // 👉🏻 Hello, world!
   *
   * // with resolved mentions text
   * const markdown = toMarkdown({
   *   resolveMentionsText: (entityIds) => {
   *     return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
   *   },
   * ```
   */
  readonly toMarkdown: (opts?: {
    resolveMentionsText?: ResolveMentionsTextCallback
  }) => string
}

/**
 * Returns document export tools.
 *
 * @example
 * ```tsx
 * const { toJSON, toMarkdown } = useExport()
 * ```
 */
export function useExport(): UseExportReturnType {
  const { editor } = useComposer()

  const toJSON = useStableCallback(() => editor.export.toJSON())
  const toMarkdown = useStableCallback(
    (opts?: { resolveMentionsText?: ResolveMentionsTextCallback }) =>
      editor.export.toMarkdown(opts),
  )

  return {
    toJSON,
    toMarkdown,
  }
}

// --- Listeners ------─────────────────────────────────────────-----

/**
 * Get informed when an error is thrown.
 *
 * @example
 * ```tsx
 * useErrorsListener(({ error }) => {
 *   console.log(error)
 * })
 * ```
 */
export function useErrorsListener(
  listener: (event: DactyloErrorEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.errors.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when a tool is executed successfully or not.
 *
 * @example
 * ```tsx
 * useToolsListener(({ tool, status }) => {
 *   console.log(tool, status)
 * })
 * ```
 */
export function useToolsListener(
  listener: (event: DactyloToolEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.tools.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when a command is executed successfully or not.
 *
 * @example
 * ```tsx
 * useCommandsListener(({ command, status }) => {
 *   console.log(command, status)
 * })
 * ```
 */
export function useCommandsListener(
  listener: (event: DactyloCommandEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.commands.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when a transaction did apply successfully.
 *
 * @example
 * ```tsx
 * useTransactionDidApplyListener((transaction) => {
 *   console.log(transaction)
 * })
 * ```
 */
export function useTransactionDidApplyListener(
  listener: (transaction: Transaction) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.transactionDidApply.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when a transaction did reject.
 *
 * @example
 * ```tsx
 * useTransactionDidRejectListener((transaction) => {
 *   console.log(transaction)
 * })
 * ```
 */
export function useTransactionDidRejectListener(
  listener: (transaction: Transaction) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.transactionDidReject.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when the mention buffer is changing..
 *
 * @example
 * ```tsx
 * useMentionBufferListener((event) => {
 *   console.log(event)
 * })
 * ```
 */
export function useMentionBufferListener(
  listener: (event: MentionBufferEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.mentionBuffer.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when a mention was created.
 *
 * @example
 * ```tsx
 * useMentionDidCreatedListener((event) => {
 *   console.log(event)
 * })
 * ```
 */
export function useMentionDidCreatedListener(
  listener: (event: MentionDidCreatedEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.mentionDidCreated.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when the command trigger buffer is changing.
 *
 * @example
 * ```tsx
 * useCommandTriggerBufferListener((event) => {
 *   console.log(event)
 * })
 * ```
 */
export function useCommandTriggerBufferListener(
  listener: (event: CommandTriggerBufferEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.commandTriggerBuffer.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when the emojis trigger buffer is changing.
 *
 * @example
 * ```tsx
 * useEmojisTriggerBufferListener((event) => {
 *   console.log(event)
 * })
 * ```
 */
export function useEmojisTriggerBufferListener(
  listener: (event: EmojisTriggerBufferEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.emojisTriggerBuffer.subscribe(stableListener),
    [editor, stableListener],
  )
}

/**
 * Get informed when the IME composition session changes.
 *
 * @example
 * ```tsx
 * useIMECompositionListener((event) => {
 *   console.log(event)
 * })
 * ```
 */
export function useIMECompositionListener(
  listener: (event: IMECompositionEvent) => void,
): void {
  const { editor } = useComposer()
  const stableListener = useStableCallback(listener)

  useEffect(
    () => editor.events.imeComposition.subscribe(stableListener),
    [editor, stableListener],
  )
}

// --- Convenience DX helpers ------─────────────────────────────────

/**
 * Returns the label as string of the block type based on the current selection.
 *
 * For a {@link RangeSelection}, the label is set only if the anchor and focus block IDs are the same.
 *
 * @example
 * ```tsx
 * const label = useBlockTypeLabelFromSelection()
 * console.log(label)
 * ```
 */
export function useBlockTypeLabelFromSelection(): string | null {
  const { read } = useBlocks()

  return useEditorContextStore(({ selection }) => {
    let blockId: BlockId | null = null
    if (selection?.__type === 'cursor') {
      // oxlint-disable-next-line prefer-destructuring
      blockId = selection.anchor.blockId
    } else if (selection?.__type === 'range') {
      blockId =
        selection.anchor.blockId === selection.focus.blockId
          ? selection.anchor.blockId
          : null
    }

    if (blockId === null) {
      return null
    }

    const block = read(blockId)
    if (block === null) {
      return null
    }

    return getBlockTypeLabel(block)
  })
}
