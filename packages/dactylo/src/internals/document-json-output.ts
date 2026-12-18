import type {
  Block,
  BulletListItemBlock,
  CheckboxListItemBlock,
  DividerBlock,
  HeadingBlock,
  NumberedListItemBlock,
  ParagraphBlock,
  QuoteBlock,
  UnpositionedBlock,
} from './blocks'
import type { DocumentState } from './document'
import type {
  ToContentJson,
  ToDiscussionsJsonOutput,
  ToJsonOutput,
} from './document-json-schema'
import type { InlineDiscussion } from './inline-discussions'
import type {
  InlineNode,
  LineBreakNode,
  LinkNode,
  MentionNode,
  TextNode,
} from './inline-nodes'
import type { DateToString } from './types'
import { assertNever, dateToIsoString, dateToIsoStringOrNull } from './utils'

/** JSON output schema for {@link InlineDiscussion}. */
export type InlineDiscussionJsonOutput = DateToString<InlineDiscussion>

/** JSON output schema for {@link TextNode}. */
export type TextNodeJsonOutput = ToDiscussionsJsonOutput<ToJsonOutput<TextNode>>

/** JSON output schema for {@link LinkNode}. */
export type LinkNodeJsonOutput = ToDiscussionsJsonOutput<ToJsonOutput<LinkNode>>

/** JSON output schema for {@link MentionNode}. */
export type MentionNodeJsonOutput = ToDiscussionsJsonOutput<
  ToJsonOutput<MentionNode>
>

/** JSON output schema for {@link LineBreakNode}. */
export type LineBreakNodeJsonOutput = ToJsonOutput<LineBreakNode>

/** JSON output schema for {@link InlineNode}. */
export type InlineNodeJsonOutput =
  | TextNodeJsonOutput
  | LinkNodeJsonOutput
  | MentionNodeJsonOutput
  | LineBreakNodeJsonOutput

/** JSON output schema for {@link HeadingBlock}. */
export type HeadingBlockJsonOutput = ToContentJson<
  ToJsonOutput<HeadingBlock>,
  InlineNodeJsonOutput
>

/** JSON output schema for {@link ParagraphBlock}. */
export type ParagraphBlockJsonOutput = ToContentJson<
  ToJsonOutput<ParagraphBlock>,
  InlineNodeJsonOutput
>
/** JSON output schema for {@link QuoteBlock}. */
export type QuoteBlockJsonOutput = ToContentJson<
  ToJsonOutput<QuoteBlock>,
  InlineNodeJsonOutput
>
/** JSON output schema for {@link BulletListItemBlock}. */
export type BulletListItemBlockJsonOutput = ToContentJson<
  ToJsonOutput<BulletListItemBlock>,
  InlineNodeJsonOutput
>
/** JSON output schema for {@link NumberedListItemBlock}. */
export type NumberedListItemBlockJsonOutput = ToContentJson<
  ToJsonOutput<NumberedListItemBlock>,
  InlineNodeJsonOutput
>
/** JSON output schema for {@link CheckboxListItemBlock}. */
export type CheckboxListItemBlockJsonOutput = ToContentJson<
  ToJsonOutput<CheckboxListItemBlock>,
  InlineNodeJsonOutput
>
/** JSON output schema for {@link DividerBlock}. */
export type DividerBlockJsonOutput = ToJsonOutput<DividerBlock>
/** JSON output schema for {@link Block}. */
export type BlockJsonOutput =
  | HeadingBlockJsonOutput
  | ParagraphBlockJsonOutput
  | QuoteBlockJsonOutput
  | BulletListItemBlockJsonOutput
  | NumberedListItemBlockJsonOutput
  | CheckboxListItemBlockJsonOutput
  | DividerBlockJsonOutput

/**
 * `DocumentJsonOutput` is the JSON schema {@link Dactylo} emits to
 * persist or send the document somewhere else.
 *
 * It's the outbound contract for {@link DactyloExportApi}:
 * a JSON-serializable tree of blocks derived from the live {@link DocumentState}.
 * {@link Dactylo} owns identity where consumers get content. It's not {@link DocumentState}.
 *
 * ```md
 * DocumentState / EditorContext   ← the in-memory source of truth
 *        │
 *        ▼
 * serializeDocumentToJson()
 *   serializeBlockToJson()        ← drops `id`, `posKey`, `parentId`
 *   serializeInlineNodeToJson()   ← drops `id`, keeps mention `uid`
 *   Date → ISO string
 *   `__type` → `type`
 *        │
 *        ▼
 * DocumentJsonOutput
 *   { blocks: [ { type, content, … } ] }
 *        │
 *        ▼
 * JSON to a DB / API / file
 * ```
 *
 * What {@link Dactylo} owns vs what developers receive:
 *
 * | Field                     | In {@link DocumentState}              | In this JSON                         |
 * |---------------------------|---------------------------------------|--------------------------------------|
 * | Block / inline node `id`  | branded (`bl_…`, `nd_…`)              | omitted                              |
 * | Mention `uid`             | branded (`mn_…`)                      | kept                                 |
 * | `posKey`                  | fractional index                      | omitted                              |
 * | `parentId`                | internal nesting pointer              | omitted (no nested blocks yet)       |
 * | `__type`                  | `"paragraph"`, `"text"`, …            | `type`                               |
 * | `createdAt`               | `Date`                                | ISO string                           |
 * | `updatedAt`               | `Date or null`                        | ISO string or `null`                 |
 * | discussion `createdAt`    | `Date`                                | ISO string                           |
 * | discussion `updatedAt`    | `Date or null`                        | ISO string or `null`                 |
 * | `blocks`                  | a `Map` + `blockOrderById`            | a plain array, top to bottom         |
 *
 * Round-trip: this object is a valid {@link DocumentJsonInput}.
 * Re-importing mints new ids and posKeys is intentional.
 *
 * Nested blocks (`parentId` / `children`) are not supported yet.
 *
 * @example
 * ```ts
 * const json = editor.export.toJson()
 * // JSON output:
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
export interface DocumentJsonOutput {
  /** Blocks in the document, top to bottom. */
  readonly blocks: readonly BlockJsonOutput[]
}

/**
 * Identity cache when serializing a {@link DocumentState} to a {@link DocumentJsonOutput}.
 *
 * {@link DocumentState} is immutable: an unchanged {@link Block} keeps the same
 * object reference after a transaction. Caching JSON by that identity means
 * a single keystroke re-serializes one node, not the whole document.
 *
 * WeakMaps do not pin old blocks; GC collects JSON for blocks that left the tree.
 */
export interface DocumentJsonExportCache {
  /** Last {@link DocumentState} that produced {@link json}. */
  state: DocumentState | null

  /** Last serialized document, reused when `state` is unchanged. */
  json: DocumentJsonOutput | null

  /** Per-block JSON, keyed by live block identity. */
  readonly blocks: WeakMap<Block | UnpositionedBlock, BlockJsonOutput>

  /** Per-node JSON, keyed by live inline-node identity. */
  readonly nodes: WeakMap<InlineNode, InlineNodeJsonOutput>
}

/** Creates an empty {@link DocumentJsonExportCache}. */
export function createDocumentJsonExportCache(): DocumentJsonExportCache {
  return {
    blocks: new WeakMap(),
    json: null,
    nodes: new WeakMap(),
    state: null,
  }
}

/** Serializes an {@link InlineDiscussion} to JSON, converting dates to ISO strings. */
export function serializeInlineDiscussionToJson(
  discussion: InlineDiscussion,
): DateToString<InlineDiscussion> {
  return {
    id: discussion.id,
    resolved: discussion.resolved,
    data: discussion.data,
    createdAt: dateToIsoString(discussion.createdAt),
    updatedAt: dateToIsoStringOrNull(discussion.updatedAt),
  }
}

/**
 * Serializes an {@link InlineNode} to a {@link InlineNodeJsonOutput}.
 * Drops `id`, renames `__type` to `type` and converts dates to ISO strings
 * (including nested {@link InlineDiscussion} dates).
 * Shallow-copies `metadata` and `marks.
 */
export function serializeInlineNodeToJson(
  node: InlineNode,
  cache?: DocumentJsonExportCache,
): InlineNodeJsonOutput {
  const cached = cache?.nodes.get(node)
  if (cached !== undefined) {
    return cached
  }

  const type = node.__type
  switch (type) {
    case 'text': {
      const json: TextNodeJsonOutput = {
        type: 'text',
        createdAt: dateToIsoString(node.createdAt),
        updatedAt: dateToIsoStringOrNull(node.updatedAt),
        metadata: { ...node.metadata },
        text: node.text,
        marks: { ...node.marks },
        discussions: node.discussions.map(serializeInlineDiscussionToJson),
      }

      cache?.nodes.set(node, json)
      return json
    }
    case 'link': {
      const json: LinkNodeJsonOutput = {
        type: 'link',
        createdAt: dateToIsoString(node.createdAt),
        updatedAt: dateToIsoStringOrNull(node.updatedAt),
        metadata: { ...node.metadata },
        url: {
          href: node.url.href,
          title: node.url.title,
        },
        text: node.text,
        marks: { ...node.marks },
        discussions: node.discussions.map(serializeInlineDiscussionToJson),
      }

      cache?.nodes.set(node, json)
      return json
    }
    case 'line_break': {
      const json: LineBreakNodeJsonOutput = {
        type: 'line_break',
        createdAt: dateToIsoString(node.createdAt),
        updatedAt: dateToIsoStringOrNull(node.updatedAt),
        metadata: { ...node.metadata },
      }

      cache?.nodes.set(node, json)
      return json
    }
    case 'mention': {
      const json: MentionNodeJsonOutput = {
        type: 'mention',
        createdAt: dateToIsoString(node.createdAt),
        updatedAt: dateToIsoStringOrNull(node.updatedAt),
        metadata: { ...node.metadata },
        entity: {
          id: node.entity.id,
          data: node.entity.data,
        },
        uid: node.uid,
        discussions: node.discussions.map(serializeInlineDiscussionToJson),
      }

      cache?.nodes.set(node, json)
      return json
    }
    default: {
      assertNever(type, {
        hint: 'DocumentJsonOutput/serializeInlineNodeToJson',
      })
    }
  }
}

/**
 * Serializes a block's inline content to a JSON output array.
 * Reuses cached node JSON when the live node identity did not change.
 */
export function serializeInlineContentToJson(
  content: readonly InlineNode[],
  cache?: DocumentJsonExportCache,
): InlineNodeJsonOutput[] {
  const nodes: InlineNodeJsonOutput[] = []
  for (const node of content) {
    nodes.push(serializeInlineNodeToJson(node, cache))
  }
  return nodes
}

/**
 * Serializes a {@link Block} to a {@link BlockJsonOutput}.
 * Drops `id`, `posKey`, `parentId` properties, renames `__type` to `type`
 * and converts dates to ISO strings.
 */
export function serializeBlockToJson(
  block: Block | UnpositionedBlock,
  cache?: DocumentJsonExportCache,
): BlockJsonOutput {
  const cached = cache?.blocks.get(block)
  if (cached !== undefined) {
    return cached
  }

  const type = block.__type
  switch (type) {
    case 'paragraph': {
      const json: ParagraphBlockJsonOutput = {
        type: 'paragraph',
        createdAt: dateToIsoString(block.createdAt),
        updatedAt: dateToIsoStringOrNull(block.updatedAt),
        metadata: { ...block.metadata },
        content: serializeInlineContentToJson(block.content, cache),
      }

      cache?.blocks.set(block, json)
      return json
    }
    case 'quote': {
      const json: QuoteBlockJsonOutput = {
        type: 'quote',
        createdAt: dateToIsoString(block.createdAt),
        updatedAt: dateToIsoStringOrNull(block.updatedAt),
        metadata: { ...block.metadata },
        content: serializeInlineContentToJson(block.content, cache),
      }

      cache?.blocks.set(block, json)
      return json
    }
    case 'heading': {
      const json: HeadingBlockJsonOutput = {
        type: 'heading',
        createdAt: dateToIsoString(block.createdAt),
        updatedAt: dateToIsoStringOrNull(block.updatedAt),
        metadata: { ...block.metadata },
        content: serializeInlineContentToJson(block.content, cache),
        level: block.level,
      }

      cache?.blocks.set(block, json)
      return json
    }
    case 'bullet_list_item': {
      const json: BulletListItemBlockJsonOutput = {
        type: 'bullet_list_item',
        createdAt: dateToIsoString(block.createdAt),
        updatedAt: dateToIsoStringOrNull(block.updatedAt),
        metadata: { ...block.metadata },
        content: serializeInlineContentToJson(block.content, cache),
      }

      cache?.blocks.set(block, json)
      return json
    }
    case 'numbered_list_item': {
      const json: NumberedListItemBlockJsonOutput = {
        type: 'numbered_list_item',
        createdAt: dateToIsoString(block.createdAt),
        updatedAt: dateToIsoStringOrNull(block.updatedAt),
        metadata: { ...block.metadata },
        content: serializeInlineContentToJson(block.content, cache),
        variant: block.variant,
        markerNumbering: block.markerNumbering,
      }

      cache?.blocks.set(block, json)
      return json
    }
    case 'checkbox_list_item': {
      const json: CheckboxListItemBlockJsonOutput = {
        checked: block.checked,
        type: 'checkbox_list_item',
        createdAt: dateToIsoString(block.createdAt),
        updatedAt: dateToIsoStringOrNull(block.updatedAt),
        metadata: { ...block.metadata },
        content: serializeInlineContentToJson(block.content, cache),
      }

      cache?.blocks.set(block, json)
      return json
    }
    case 'divider': {
      const json: DividerBlockJsonOutput = {
        type: 'divider',
        createdAt: dateToIsoString(block.createdAt),
        updatedAt: dateToIsoStringOrNull(block.updatedAt),
        metadata: { ...block.metadata },
      }

      cache?.blocks.set(block, json)
      return json
    }
    default: {
      assertNever(type, { hint: 'DocumentJsonOutput/serializeBlockToJson' })
    }
  }
}

/**
 * Serializes a {@link DocumentState} to a {@link DocumentJsonOutput}.
 * Update the cache if needed with the new state and return the serialized document.
 *
 * Efficiency:
 *  - Repeat call on the same state is O(1)
 *  - After a transaction, unchanged blocks hit the WeakMap (same object identity)
 *  - Work is O(K) for `K` changed blocks / node, plus O(n) to write the new array.
 */
export function serializeDocumentToJson(
  state: DocumentState,
  cache?: DocumentJsonExportCache,
): DocumentJsonOutput {
  if (cache && cache.state === state && cache.json !== null) {
    return cache.json
  }

  const blocks: BlockJsonOutput[] = []
  for (const blockId of state.blockOrderById) {
    const block = state.blocks.get(blockId)
    if (!block) {
      continue
    }

    blocks.push(serializeBlockToJson(block, cache))
  }

  const output: DocumentJsonOutput = {
    blocks,
  }

  if (cache) {
    cache.state = state
    cache.json = output
  }

  return output
}
