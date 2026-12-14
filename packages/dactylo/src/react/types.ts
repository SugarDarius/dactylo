import type { Dactylo, DactyloOptions } from '../dactylo'
import type {
  BlockId,
  BulletListItemBlock,
  CheckboxListItemBlock,
  DividerBlock,
  HeadingBlock,
  NumberedListItemBlock,
  ParagraphBlock,
  QuoteBlock,
} from '../internals/blocks'
import type { DocumentJsonOutput } from '../internals/document-json-output'
import type {
  InlineNode,
  LineBreakNode,
  LinkNode,
  MentionNode,
  NodeId,
  TextNode,
} from '../internals/inline-nodes'

// --- Anchor Element Store ──────────────────────-------------------

/**
 * Store for keeping track of an anchor element in the DOM.
 * @private
 */
export interface AnchorElementStore<T extends HTMLElement> {
  /** Returns the DOM element. */
  getSnapshot: () => T | null

  /** Assigns the DOM element for being used externally. */
  setElement: (element: T | null) => void

  /** Subscribes to React's tree changes for updating the DOM element reference. */
  subscribe: (listener: () => void) => () => void
}

// --- Composer Context ──────────────────────────────────────-------

/** Main Composer context. */
export interface ComposerContext {
  /** The {@link Dactylo} editor instance. */
  editor: Dactylo

  /**
   * Inline query anchor element store.
   * @internal
   */
  iqaes: AnchorElementStore<HTMLSpanElement>
}

// --- Composer.Root ─────────────────────────────────────────-------

/**
 * Props for declaring the composer onchange component.
 * @private
 */
export interface ComposerOnChangeProps {
  onChange?: (json: DocumentJsonOutput) => void
  onChangeDebounceMs?: number
}

/** Props for declaring the composer root component. */
export interface ComposerRootProps
  extends
    Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange'>,
    DactyloOptions {
  /**
   * Whether to render the composer root only on the client side.
   * 👉🏻 Set it to `false` if there is server-side rendering in the app
   * you're building the composer for to avoid hydration issues.
   *
   * Defaults to `false`.
   */
  clientOnly?: boolean

  /**
   * Callback function triggered when the {@link DocumentState} changes.
   * Selection-only updates do not fire it.
   *
   * Do not fires neither after the transactions applied for `initialContent` prop are made.
   *
   * @param json - The {@link DocumentJsonOutput} of the document.
   *
   * @example
   * ```tsx
   * <Composer.Root
   *  onChange={(json) => {
   *    localStorage.set('document', JSON.stringify(json))
   *    // JSON output:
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
   *  }}
   * />
   * ```
   */
  onChange?: (json: DocumentJsonOutput) => void

  /**
   * The debounce time in milliseconds for calling the `onChange` callback.
   * Use it to prevent excessive calls to DB or API when the user is typing.
   *
   * Defaults to `0`.
   *
   * @example
   * ```tsx
   * <Composer.Root
   *  onChange={(json) => { saveToDb(json) })
   *  onChangeDebounceMs={300}
   * />
   * ```
   */
  onChangeDebounceMs?: number
}

// --- Composer.Editable ─────────────────────────────────────────---

/** Props for declaring an inline query node component. */
export interface ComposerInlineQueryNodeProps {
  /** Unique identifier for the node. */
  nodeId: NodeId

  /** Text content of the node. */
  text: string
}

/** Props for declaring a text node component. */
export interface ComposerTextNodeProps extends Omit<
  React.HTMLAttributes<HTMLSpanElement>,
  'children'
> {
  /** The text node to render. */
  node: TextNode
}

/** Props for declaring a link node component. */
export interface ComposerLinkNodeProps extends React.HTMLAttributes<
  Omit<HTMLAnchorElement, 'href' | 'title' | 'children'>
> {
  /** The link node to render. */
  node: LinkNode
}

/** Props for declaring a line break node component. */
export interface ComposerLineBreakNodeProps extends Omit<
  React.HTMLAttributes<HTMLBRElement>,
  'children'
> {
  /** The line break node to render. */
  node: LineBreakNode
}

/** Props for declaring a mention node component. */
export interface ComposerMentionNodeProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** The mention node to render. */
  node: MentionNode
}

/** Props for declaring a slot inline content component. */
export interface ComposerSlotInlineContentProps {
  /** The inline content to render. */
  content: readonly InlineNode[]
}

/** Base props for declaring a block component. */
export interface ComposerBlockBaseProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children'
> {
  /** At which index the block is rendered inside `<Composer.Editable />`. */
  blockIndex: number

  /** Overrides that can be applied to block components. */
  overrides?: {
    /** Override placeholder on top of {@link DactyloStaticConfig} at component level. */
    placeholder?: string
  }
}

/** Props for declaring a paragraph block component. */
export interface ComposerParagraphBlockProps extends ComposerBlockBaseProps {
  /** The paragraph block to render. */
  block: ParagraphBlock
}

/** Props for declaring a quote block marker border component. */
export type ComposerQuoteBlockMarkerBorderProps =
  React.HTMLAttributes<HTMLElement>

/** Props for declaring a quote block component. */
export interface ComposerQuoteBlockProps extends ComposerBlockBaseProps {
  /** The quote block to render. */
  block: QuoteBlock

  /**
   * Slot overrides for `<Composer.QuoteBlock />`.
   *
   * @example
   * ```tsx
   * import { QuoteMarkerBorder } from '~/component/ui/quote-marker-border'
   *
   * <Composer.QuoteBlock
   *   components={{
   *     MarkerBorder: (attributes) => (
   *       <QuoteMarkerBorder {...attributes} />
   *     ),
   *   }}
   * />
   * ```
   */
  components?: {
    /** Slot override for the quote block marker border. */
    MarkerBorder: React.ComponentType<ComposerQuoteBlockMarkerBorderProps>
  }
}

/** Props for declaring a heading block component. */
export interface ComposerHeadingBlockProps extends ComposerBlockBaseProps {
  /** The heading block to render. */
  block: HeadingBlock
}

/** Props for declaring a bullet list item block marker dot component. */
export type ComposerBulletListItemBlockMarkerDotProps =
  React.HTMLAttributes<HTMLElement>

/** Props for declaring a bullet list item block component. */
export interface ComposerBulletListItemBlockProps extends ComposerBlockBaseProps {
  /** The bullet list item block to render. */
  block: BulletListItemBlock

  /**
   * Slot overrides for `<Composer.BulletListItemBlock />`.
   *
   * @example
   * ```tsx
   * import { BulletMarkerDot } from '~/component/ui/bullet-marker'
   *
   * <Composer.BulletListItemBlock
   *   components={{
   *     MarkerDot: (attributes) => (
   *       <BulletMarkerDot {...attributes} />
   *     ),
   *   }}
   * />
   * ```
   */
  components?: {
    /** Slot override for the bullet list item marker dot. */
    MarkerDot?: React.ComponentType<ComposerBulletListItemBlockMarkerDotProps>
  }
}

/** Props for declaring a numbered list item block marker numbering component. */
export interface ComposerNumberedListItemBlockMarkerNumberingProps extends React.HTMLAttributes<HTMLElement> {
  /** The numbered list item block marker numbering to render. */
  numbering: string
}

/** Props for declaring a numbered list item block component. */
export interface ComposerNumberedListItemBlockProps extends ComposerBlockBaseProps {
  /** The numbered list item block to render. */
  block: NumberedListItemBlock

  /**
   * Slot overrides for `<Composer.NumberedListItemBlock />`.
   *
   * @example
   * ```tsx
   * import { NumberedListItemMarkerNumbering } from '~/component/ui/numbered-list-item-marker-numbering'
   *
   * <Composer.NumberedListItemBlock
   *   components={{
   *     MarkerNumbering: ({ numbering, ...props }) => (
   *       <NumberedListItemMarkerNumbering numbering={numbering} {...props} />
   *     ),
   *   }}
   * />
   * ```
   */
  components?: {
    /** Slot override for the numbered list item marker numbering. */
    MarkerNumbering: React.ComponentType<ComposerNumberedListItemBlockMarkerNumberingProps>
  }
}

/** Props for declaring a checkbox list item block checkbox component. */
export interface ComposerCheckboxListItemCheckboxProps extends React.HTMLAttributes<HTMLElement> {
  /** Whether the checkbox is disabled because the editor is read-only. */
  disabled: boolean

  /** Whether the checkbox is checked. */
  checked: boolean

  /** An internal callback function that is called when the checkbox is checked or unchecked. */
  onCheckedChange: (checked: boolean) => void
}
/** Props for declaring a checkbox list item block component. */
export interface ComposerCheckboxListItemBlockProps extends ComposerBlockBaseProps {
  /** The checkbox list item block to render. */
  block: CheckboxListItemBlock

  /** An external callback function that is called when the checkbox list item block is checked or unchecked. */
  onCheckedChange?: (checked: boolean) => void

  /**
   * Slot overrides for `<Composer.CheckboxListItemBlock />`.
   *
   * @example
   * ```tsx
   * import { Checkbox } from '~/component/ui/checkbox'
   *
   * <Composer.CheckboxListItemBlock
   *   components={{
   *     Checkbox: ({ disabled, checked, onCheckedChange, ...props }) => (
   *       <Checkbox disabled={disabled} checked={checked} onCheckedChange={onCheckedChange} {...props} />
   *     ),
   *   }}
   * />
   * ```
   */
  components?: {
    /** Slot override for the checkbox list item block checkbox. */
    Checkbox: React.ComponentType<ComposerCheckboxListItemCheckboxProps>
  }
}

/** Props for declaring a divider block separator component. */
export type ComposerDividerBlockSeparatorProps =
  React.HTMLAttributes<HTMLElement>

/** Props for declaring a divider block component. */
export interface ComposerDividerBlockProps extends Omit<
  ComposerBlockBaseProps,
  'overrides'
> {
  /** The divider block to render. */
  block: DividerBlock

  /**
   * Slot overrides for `<Composer.DividerBlock />`.
   *
   * @example
   * ```tsx
   * import { DividerBlockSeparator } from '~/component/ui/divider-block-separator'
   *
   * <Composer.DividerBlock
   *   components={{
   *     Separator: (attributes) => (
   *       <DividerBlockSeparator {...attributes} />
   *     ),
   *   }}
   * />
   * ```
   */
  components?: {
    /** Slot override for the divider block separator. */
    Separator: React.ComponentType<ComposerDividerBlockSeparatorProps>
  }
}

/** Props for declaring a slot block component. */
export interface ComposerSlotBlockProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The block ID to render. */
  blockId: BlockId

  /** At which index the block is rendered inside `<Composer.Editable />`. */
  blockIndex: number
}

/**
 * Slot overrides for `<Composer.Editable />`.
 *
 * Each override must render the matching `<Composer.* />` primitive.
 * The primitive owns editor DOM (block attrs, contentEditable, inline slots).
 *
 * @example
 * ```tsx
 * <Composer.Editable
 *   components={{
 *     ParagraphBlock: ({ block, ...props }) => (
 *       <div className='my-paragraph-wrapper>
 *         <Composer.ParagraphBlock block={block} {...props} />
 *       </div>
 *     ),
 *   }}
 * />
 * ```
 */
export interface ComposeEditableComponents {
  /** Slot override for {@link ParagraphBlock}. */
  ParagraphBlock?: React.ComponentType<ComposerParagraphBlockProps>

  /** Slot override for {@link QuoteBlock}. */
  QuoteBlock?: React.ComponentType<ComposerQuoteBlockProps>

  /** Slot override for {@link HeadingBlock}. */
  HeadingBlock?: React.ComponentType<ComposerHeadingBlockProps>

  /** Slot override for {@link BulletListItemBlock}. */
  BulletListItemBlock?: React.ComponentType<ComposerBulletListItemBlockProps>

  /** Slot override for {@link NumberedListItemBlock}. */
  NumberedListItemBlock?: React.ComponentType<ComposerNumberedListItemBlockProps>

  /** Slot override for {@link CheckboxListItemBlock}. */
  CheckboxListItemBlock?: React.ComponentType<ComposerCheckboxListItemBlockProps>

  /** Slot override for {@link DividerBlock}. */
  DividerBlock?: React.ComponentType<ComposerDividerBlockProps>

  /** Slot override for {@link TextNode}. */
  TextNode?: React.ComponentType<ComposerTextNodeProps>

  /** Slot override for {@link LinkNode}. */
  LinkNode?: React.ComponentType<ComposerLinkNodeProps>

  /** Slot override for {@link LineBreakNode}. */
  LineBreakNode?: React.ComponentType<ComposerLineBreakNodeProps>

  /** Slot override for {@link MentionNode}. */
  MentionNode?: React.ComponentType<ComposerMentionNodeProps>
}

/** Context for `<Composer.Editable />`. */
export interface ComposerEditableContext {
  /**
   * Slot overrides for `<Composer.Editable />`.
   *
   * Each override must render the matching `<Composer.* />` primitive.
   * The primitive owns editor DOM (block attrs, contentEditable, inline slots).
   *
   * @example
   * ```tsx
   * <Composer.Editable
   *   components={{
   *     ParagraphBlock: ({ block, ...props }) => (
   *       <div className='my-paragraph-wrapper>
   *         <Composer.ParagraphBlock block={block} {...props} />
   *       </div>
   *     ),
   *   }}
   * />
   * ```
   */
  components: ComposeEditableComponents
}

/** Props for declaring the composer editable component. */
export interface ComposerEditableProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Whether to place the cursor in the editor at the document end after initial mount. */
  autoFocus?: boolean

  /**
   * Slot overrides for `<Composer.Editable />`.
   *
   * Each override must render the matching `<Composer.* />` primitive.
   * The primitive owns editor DOM (block attrs, contentEditable, inline slots).
   *
   * @example
   * ```tsx
   * <Composer.Editable
   *   components={{
   *     ParagraphBlock: ({ block, ...props }) => (
   *       <div className='my-paragraph-wrapper>
   *         <Composer.ParagraphBlock block={block} {...props} />
   *       </div>
   *     ),
   *   }}
   * />
   * ```
   */
  components?: ComposeEditableComponents
}
