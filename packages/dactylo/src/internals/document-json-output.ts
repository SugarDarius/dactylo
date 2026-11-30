import type {
  Block,
  BulletListItemBlock,
  CheckboxListItemBlock,
  DividerBlock,
  HeadingBlock,
  NumberedListItemBlock,
  ParagraphBlock,
  QuoteBlock,
} from './blocks'
import { isBlockWithInlineContent } from './blocks'
import type { DocumentState } from './document'
import type { ToContentJson, ToJsonOutput } from './document-json-schema'
import type { Marks } from './marks'
import type {
  InlineNode,
  LineBreakNode,
  LinkNode,
  MentionNode,
  TextNode,
} from './nodes'
import { assertNever } from './utils'

/** JSON output schema for {@link TextNode}. */
export type TextNodeJsonOutput = ToJsonOutput<TextNode>

/** JSON output schema for {@link LinkNode}. */
export type LinkNodeJsonOutput = ToJsonOutput<LinkNode>

/** JSON output schema for {@link MentionNode}. */
export type MentionNodeJsonOutput = ToJsonOutput<MentionNode>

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
 *   serializeInlineNodeToJson()   ← drops `id`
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
 * | `posKey`                  | fractional index                      | omitted                              |
 * | `parentId`                | internal nesting pointer              | omitted (no nested blocks yet)       |
 * | `__type`                  | `"paragraph"`, `"text"`, …            | `type`                               |
 * | `createdAt`               | `Date`                                | ISO string                           |
 * | `updatedAt`               | `Date or null`                        | ISO string or `null`                 |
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
 * // JSON output schema:
 * {
 *   blocks:
 *    [
 *      { type: 'paragraph', content: [{ type: 'text', text: 'Hello', … }] },
 *      { type: 'heading', content: [{ type: 'text', text: 'World', … }] },
 *    ]
 * }
 * ```
 */
export interface DocumentJsonOutput {
  /** Blocks in the document, top to bottom. */
  readonly blocks: readonly BlockJsonOutput[]
}
