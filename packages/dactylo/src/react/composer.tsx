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
import type { DocumentState, DocumentStatus } from '../internals/document'
import type {
  DocumentJsonInput,
  InlineNodeJsonInput,
} from '../internals/document-json-input'
import { paintTextForDOM } from '../internals/dom'
import {
  isPortaledPopupTarget,
  isTypingTarget,
  shouldReclaimCaretOnFocusEvent,
} from '../internals/dom-manager'
import type { EditorContext } from '../internals/editor-context'
import type { IMECompositionEvent } from '../internals/ime-composition-manager'
import type { InlineDiscussion } from '../internals/inline-discussions'
import type {
  InlineNodeWithEditableText,
  NodeId,
} from '../internals/inline-nodes'
import { isMarkEnabled } from '../internals/marks'
import type { MarkKey } from '../internals/marks'
import type {
  InsertInlineNodeSpec,
  InsertOrMoveBlockPosition,
  MutateBlockSpec,
  PatchInlineNodeSpec,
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

/**
 * Returns a function to set the editor to editable or not.
 *
 * @example
 * ```tsx
 * const setEditable = useSetEditable()
 * setEditable(true)
 * setEditable(false, 'ai-agent')
 * ```
 */
export function useSetEditable() {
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

/**
 * Returns document commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, clear, replace } = useDocument()
 *
 * // tools
 * const empty = isEmpty()
 * console.log(empty)
 *
 * // commands
 * clear()
 * clear('ai-agent')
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
export function useDocument() {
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

  return { isEmpty, clear, replace } as const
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

/**
 * Returns selection queries and focus commands.
 *
 * @example
 * ```tsx
 * const { withCursorIn, withRangeIn, isSelectedBlock, focus, blur } = useFocus()
 *
 * console.log(withCursorIn(blockId), withRangeIn(blockId), isSelectedBlock(blockId))
 *
 * focus()
 * blur()
 * ```
 */
export function useFocus() {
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
  } as const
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

/**
 * Returns mark queries and commands.
 *
 * @example
 * ```tsx
 * const { isActive, toggle } = useMarks()
 * console.log(isActive('bold'))
 * toggle('bold')
 * toggle('bold', 'ai-agent')
 * ```
 */
export function useMarks() {
  const { editor } = useComposer()

  const isActive = useStableCallback((mark: MarkKey) =>
    editor.marks.tools.isActive(mark),
  )

  const toggle = useStableCallback(
    (mark: MarkKey, source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.marks.commands.toggle(mark, source),
  )

  return { isActive, toggle } as const
}

/**
 * Returns for a given {@link MarkKey}:
 *  - Whether the mark is active
 *  - A `toggle` callback to enable of disable the mark
 *
 * @example
 * ```tsx
 * const { isActive, toggle } = useMark('bold')
 * console.log(isActive)
 * toggle()
 * toggle('ai-agent')
 * ```
 */
export function useMark(mark: MarkKey) {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() => editor.marks.tools.isActive(mark))

  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const toggle = useStableCallback(
    (source?: Extract<TransactionSource, 'user' | 'ai-agent'>) =>
      editor.marks.commands.toggle(mark, source),
  )

  return { active, toggle } as const
}

// --- Composer ------─────────────────────────────────────────------

/**
 * Returns composer input commands.
 *
 * @example
 * ```tsx
 * const { sendInput, sendKeydown, sendClipboard } = useComposerInput()
 * sendInput(event)
 * sendKeydown(event)
 * sendClipboard(event)
 * ```
 */
export function useComposerInput() {
  const { editor } = useComposer()

  const sendInput = useStableCallback((event: InputEvent) =>
    editor.composer.commands.sendInput(event),
  )

  const sendKeydown = useStableCallback((event: KeyboardEvent) =>
    editor.composer.commands.sendKeydown(event),
  )

  const sendClipboard = useStableCallback((event: ClipboardEvent) =>
    editor.composer.commands.sendClipboard(event),
  )

  return { sendInput, sendKeydown, sendClipboard } as const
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
 *
 * const blockId = duplicate(blockId)
 * const blockId = duplicate(blockId, 'ai-agent')
 *
 * move(blockId, { type: 'after', blockId: targetId })
 * move(blockId, { type: 'start' }, 'ai-agent')
 *
 * mutate(blockId, { kind: 'to_paragraph' })
 * mutate(blockId, { kind: 'to_paragraph' }, 'ai-agent')
 *
 * remove(blockId)
 * remove(blockId, 'ai-agent')
 *
 * // tools
 * const block = read(blockId)
 * console.log(block)
 * ```
 */
export function useBlocks() {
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
  } as const
}

/**
 * Returns paragraph commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useParagraphs()
 *
 * // commands
 * insert({ pos: { type: 'end'}, metadata: { fontColor: 'purple' } })
 * insert({content: [{ type: 'text', text: 'Hello' }], metadata: { fontColor: 'purple' } })
 * insert({}, 'ai-agent')
 *
 * patch(blockId, { metadata: { fontColor: 'red' }  })
 * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
 * patch(blockId, {}, 'ai-agent')
 *
 * // tools
 * const isEmpty = isEmpty(blockId)
 * console.log(isEmpty)
 * ```
 */
export function useParagraphs() {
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
  } as const
}

/**
 * Returns quote commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useQuotes()
 *
 * // commands
 * insert({ pos: { type: 'end' } })
 * insert({ content: [{ type: 'text', text: 'This is a quote' }], metadata: { fontColor: 'purple' } })
 * insert({}, 'ai-agent')
 *
 * patch(blockId, { metadata: { fontColor: 'red' }  })
 * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
 * patch(blockId, {}, 'ai-agent')
 *
 * // tools
 * const isEmpty = isEmpty(blockId)
 * console.log(isEmpty)
 * ```
 */
export function useQuotes() {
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
  } as const
}

/**
 * Returns heading commands and tools..
 *
 * @example
 * ```tsx
 * const { iEmpty, insert, patch } = useHeadings()
 *
 * // commands
 * insert(1)
 * insert(2, { pos: { type: 'end' } })
 * insert(3, { content: [{ type: 'text', text: 'This is a heading' }], metadata: { fontColor: 'purple' } })
 * insert(3, {}, 'ai-agent')
 *
 * patch(blockId, { level: 3 })
 * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
 * patch(blockId, {}, 'ai-agent')
 *
 * // tools
 * const isEmpty = isEmpty(blockId)
 * console.log(isEmpty)
 * ```
 */
export function useHeadings() {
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
  } as const
}

/**
 * Returns divider commands.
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
export function useDividers() {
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
  } as const
}

/**
 * Returns bullet list commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useBulletLists()
 *
 * // commands
 * insert()
 * insert({ pos: { type: 'end' } })
 * insert({ content: [{ type: 'text', text: 'This is a bullet list item' }], metadata: { fontColor: 'purple' } })
 * insert({}, 'ai-agent')
 *
 * patch(blockId, { metadata: { frontColor: 'red' }  })
 * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
 * patch(blockId, {}, 'ai-agent')
 *
 * // tools
 * const isEmpty = isEmpty(blockId)
 * console.log(isEmpty)
 * ```
 */
export function useBulletLists() {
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
  } as const
}

/**
 * Returns numbered list commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useNumberedLists()
 *
 * // commands
 * insert()
 * insert({ pos: { type: 'end' } })
 * insert({ content: [{ type: 'text', text: 'This is a numbered list item' }], metadata: { fontColor: 'purple' } })
 * insert({}, 'ai-agent')
 *
 * patch(blockId, { variant: '1' })
 * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
 * patch(blockId, {}, 'ai-agent')
 *
 * // tools
 * const isEmpty = isEmpty(blockId)
 * console.log(isEmpty)
 * ```
 */
export function useNumberedLists() {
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
  } as const
}

/**
 * Returns checkbox list commands and tools.
 *
 * @example
 * ```tsx
 * const { isEmpty, insert, patch } = useCheckboxLists()
 *
 * // commands
 * insert()
 * insert({ pos: { type: 'end' } })
 * insert({ content: [{ type: 'text', text: 'This is a checkbox list item' }], metadata: { fontColor: 'purple' } })
 * insert({}, 'ai-agent')
 *
 * patch(blockId, { checked: true })
 * patch(blockId, { content: [{ type: 'text', text: 'World' }] })
 * patch(blockId, {}, 'ai-agent')
 *
 * // tools
 * const isEmpty = isEmpty(blockId)
 * console.log(isEmpty)
 * ```
 */
export function useCheckboxLists() {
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
  } as const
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
 * base the live DOM already has a candidate text, so this hook will return `false`.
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

/**
 * Returns {@link InlineNode}s shared commands and tools.
 *
 * @example
 * ```tsx
 * const { insert, insertText, isolateText, patch, remove, read } = useInlineNodes()
 *
 * // commands
 * addDiscussion({ blockId, nodeId, from: 0, to: 5, discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } })
 * addDiscussion({ discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } })
 * addDiscussion({ blockId, nodeId, from: 0, to: 5, discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } }, 'ai-agent')
 * addDiscussion({ at: selection, discussion: { id: 'discussion-123', resolved: false, data: { awaiting: true } } }, 'ai-agent')
 *
 * insert({ spec: { type: 'mention', entity: { id: 'jane', data: { name: 'Jane' } } } })
 * insert({ spec: { type: 'line_break' }, at: selection })
 * insert({ spec: { type: 'text', text: 'Hello' }, blockId, nodeId, offset: 0 })
 * insert({ spec: { type: 'mention', entity: { id: 'jane', data: { name: 'Jane' } } } }, 'ai-agent')
 *
 * patch({ spec: { type: 'text', metadata: { value: { fontColor: 'purple' } } }, blockId, nodeId })
 * patch({ spec: { type: 'link', url: { href: 'https://example.com', title: '' } }, blockId, nodeId })
 * patch({ spec: { type: 'mention', entity: { id: 'jane', data: { name: 'Jane' } } }, blockId, nodeId }, 'ai-agent')
 *
 * insertText({ text: 'Hello' })
 * insertText({ text: '🎉', at: selection })
 * insertText({ blockId, nodeId, offset: 0, text: 'Hello' })
 * insertText({ blockId, nodeId, offset: 5, text: ' world' }, 'ai-agent')
 *
 * isolateText({ blockId, nodeId, from: 0, to: 5, metadata: { value: { fontColor: 'red' } } })
 * isolateText({ at: selection, metadata: { value: { fontColor: 'red' } } })
 * isolateText({ blockId, nodeId, from: 0, to: 5, metadata: { value: { fontColor: 'red' } } }, 'ai-agent')
 *
 * remove({ blockId, nodeId })
 * remove({ blockId, nodeId }, 'ai-agent')
 *
 * // tools
 * const node = read({ blockId, nodeId })
 * console.log(node)
 * ```
 */
export function useInlineNodes() {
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

  const insert = useStableCallback(
    (
      opts: { spec: InsertInlineNodeSpec } & (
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
    ) => editor.nodes.commands.insert(opts, source),
  )

  const patch = useStableCallback(
    (
      opts: { spec: PatchInlineNodeSpec; blockId: BlockId; nodeId: NodeId },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => editor.nodes.commands.patch(opts, source),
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
    insert,
    insertText,
    isolateText,
    patch,
    read,
    remove,
  } as const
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
export function useIsMentionBuffering() {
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
export function useMentionBufferedText() {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.mentions.tools.getBufferedText(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the pointer for the mention currently being buffered.
 *
 * @example
 * ```tsx
 * const pointer = useMentionBuffer()
 * console.log(pointer)
 * ```
 */
export function useMentionPointer() {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.mentions.tools.getPointer(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns whether a mention is currently being buffered.
 *
 * @example
 * ```tsx
 * const { isBuffering, bufferedText, confirm, dismiss, anchor } = useMention()
 * console.log(isBuffering, bufferedText)
 *
 * confirm({ entity: { id: 'user-123', data: { email: 'john@doe.dev', fullName: 'John Doe' } } })
 * dismiss({ source: 'user' })
 * ```
 */
export function useMention() {
  const { editor } = useComposer()
  const anchor = useInlineQueryAnchorElement()

  const isBuffering = useIsMentionBuffering()
  const bufferedText = useMentionBufferedText()

  const confirm = useStableCallback(
    (
      opts: { entity: { id: string; data: MNED }; metadata?: MNM },
      source?: Extract<TransactionSource, 'user' | 'ai-agent'>,
    ) => {
      editor.mentions.commands.confirm(opts, source)
    },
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
  } as const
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
export function useIsCommandTriggerBuffering() {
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
export function useCommandTriggerBufferedText() {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.commandTrigger.tools.getBufferedText(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the pointer for the command trigger currently being buffered.
 *
 * @example
 * ```tsx
 * const pointer = useCommandTriggerPointer()
 * console.log(pointer)
 * ```
 */
export function useCommandTriggerPointer() {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.commandTrigger.tools.getPointer(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns whether a command trigger is currently being buffered.
 *
 * @example
 * ```tsx
 * const { isBuffering, bufferedText, confirm, dismiss, anchor } =
 *   useCommandTrigger()
 * console.log(isBuffering, bufferedText)
 *
 * confirm()
 * dismiss()
 * ```
 */
export function useCommandTrigger() {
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
  } as const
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
export function useIsEmojisTriggerBuffering() {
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

export function useEmojisTriggerBufferedText() {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.emojisTrigger.tools.getBufferedText(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns the pointer for the emojis trigger currently being buffered.
 *
 * @example
 * ```tsx
 * const pointer = useEmojisTriggerPointer()
 * console.log(pointer)
 * ```
 */
export function useEmojisTriggerPointer() {
  const { editor } = useComposer()

  const subscribe = useStableCallback(editor.subscribe.bind(editor))
  const getSnapshot = useStableCallback(() =>
    editor.emojisTrigger.tools.getPointer(),
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Returns whether an emojis trigger is currently being buffered.
 *
 * @example
 * ```tsx
 * const { isBuffering, bufferedText, confirm, dismiss, anchor } = useEmojisTrigger()
 * console.log(isBuffering, bufferedText)
 *
 * confirm('🎉')
 * dismiss()
 * ```
 */
export function useEmojisTrigger() {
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
  } as const
}
/**
 * Returns {@link DiscussableInlineNode}s shared commands and tools.
 *
 * @example
 * ```tsx
 * const { list, read, patch, remove } = useInlineDiscussions()
 *
 * // commands
 * patch({ id: 'thread-1', resolved: true })
 * patch({ id: 'thread-1', data: { pending: false } })
 * patch({ id: 'thread-1', resolved: true, pushToHistory: true })
 * remove({ id: 'thread-1' })
 * remove({ id: 'thread-1', pushToHistory: true })
 *
 * // tools
 * const discussions = list()
 * console.log(discussions)
 *
 * const unresolvedDiscussions = list({ query: { unresolved: true } })
 * const discussionsWithMentionsText = list({ resolveMentionsText: (entityIds) => {
 *   return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
 * } })
 *
 *
 * const discussion = read('discussion-1')
 * console.log(discussion)
 *
 * const discussion = read('discussion-1', { resolveMentionsText: (entityIds) => {
 *   return Object.fromEntries(entityIds.map((id) => [id, names[id] ?? '']))
 * } })
 * ```
 */
export function useInlineDiscussions() {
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

  return { list, patch, read, remove } as const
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
}) {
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
}) {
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
) {
  const { editor } = useComposer()

  return useDocumentStateQueryStore(
    () => editor.discussions.tools.read(id, opts),
    shallow,
  )
}

// --- History ------─────────────────────────────────────────-------

/**
 * Returns history queries and commands.
 *
 * @example
 * ```tsx
 * const { canUndo, canRedo, undo, redo, clear } = useHistory()
 * ```
 */
export function useHistory() {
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

  return { canRedo, canUndo, clear, redo, undo } as const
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

/** Provider and consumer for `<Composer.Editable />`. */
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
  const { sendInput, sendKeydown, sendClipboard } = useComposerInput()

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

  /** `copy`, `cut` and `paste` event handler: the clipboard is read and written from the document model. */
  const onClipboard = useStableCallback((event: ClipboardEvent) => {
    sendClipboard(event)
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

    /** Listen to clipboard events on the editable element. */
    editable.addEventListener('copy', onClipboard)
    editable.addEventListener('cut', onClipboard)
    editable.addEventListener('paste', onClipboard)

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

      editable.removeEventListener('copy', onClipboard)
      editable.removeEventListener('cut', onClipboard)
      editable.removeEventListener('paste', onClipboard)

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
    onClipboard,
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

/**
 * Returns document export tools.
 *
 * @example
 * ```tsx
 * const { toJSON, toMarkdown } = useExport()
 *
 * // JSON output:
 * console.log(toJSON())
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
 *
 * // CommonMark output:
 * console.log(toMarkdown())
 * // Hello, world!
 * ```
 */
export function useExport() {
  const { editor } = useComposer()

  const toJSON = useStableCallback(() => editor.export.toJSON())
  const toMarkdown = useStableCallback(
    (opts?: { resolveMentionsText?: ResolveMentionsTextCallback }) =>
      editor.export.toMarkdown(opts),
  )

  return {
    toJSON,
    toMarkdown,
  } as const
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
