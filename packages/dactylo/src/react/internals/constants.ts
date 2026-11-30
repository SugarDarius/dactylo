import type { HeadingBlock } from '../../internals/blocks'

/** Root component name. */
export const COMPOSER_ROOT_NAME = 'Composer.Root'

/** OnChange component name. */
export const COMPOSER_ON_CHANGE_NAME = 'Composer.OnChange'

/** Editable component name. */
export const COMPOSER_EDITABLE_NAME = 'Composer.Editable'

/** Blocks component name. */
export const COMPOSER_BLOCKS_NAME = 'Composer.Blocks'

/** Slot block component name. */
export const COMPOSER_SLOT_BLOCK_NAME = 'Composer.SlotBlock'

/** Paragraph block component name. */
export const COMPOSER_PARAGRAPH_BLOCK_NAME = 'Composer.ParagraphBlock'

/** Quote block marker border component name. */
export const COMPOSER_QUOTE_BLOCK_MARKER_BORDER_NAME =
  'Composer.QuoteBlockMarkerBorder'

/** Quote block component name. */
export const COMPOSER_QUOTE_BLOCK_NAME = 'Composer.QuoteBlock'

/** Divider block separator component name. */
export const COMPOSER_DIVIDER_BLOCK_SEPARATOR_NAME =
  'Composer.DividerBlockSeparator'

/** Divider block component name. */
export const COMPOSER_DIVIDER_BLOCK_NAME = 'Composer.DividerBlock'

/** Heading block component name. */
export const COMPOSER_HEADING_BLOCK_NAME = 'Composer.HeadingBlock'

/** Levels of the heading blocks. */
export const COMPOSER_HEADING_LEVELS: HeadingBlock['level'][] = [
  1, 2, 3, 4, 5, 6,
]

/** Heading tags for the heading blocks. */
export const COMPOSER_HEADING_TAGS: Record<
  HeadingBlock['level'],
  `h${HeadingBlock['level']}`
> = {
  1: 'h1',
  2: 'h2',
  3: 'h3',
  4: 'h4',
  5: 'h5',
  6: 'h6',
}

/** Heading component name. */
export const COMPOSER_HEADING_NAME = (level: HeadingBlock['level']) =>
  `Composer.Heading${level}`

/** Bullet list item marker dot component name. */
export const COMPOSER_BULLET_LIST_ITEM_MARKER_DOT_NAME =
  'Composer.BulletListItemMarkerDot'

/** Bullet list item block component name. */
export const COMPOSER_BULLET_LIST_ITEM_BLOCK_NAME =
  'Composer.BulletListItemBlock'

/** Numbered list item marker numbering component name. */
export const COMPOSER_NUMBERED_LIST_ITEM_MARKER_NUMBERING_NAME =
  'Composer.NumberedListItemMarkerNumbering'

/** Numbered list item block component name. */
export const COMPOSER_NUMBERED_LIST_ITEM_BLOCK_NAME =
  'Composer.NumberedListItemBlock'

/** Checkbox list item block checkbox component name. */
export const COMPOSER_CHECKBOX_LIST_ITEM_CHECKBOX_NAME =
  'Composer.CheckboxListItemCheckbox'

/** Checkbox list item block component name. */
export const COMPOSER_CHECKBOX_LIST_ITEM_BLOCK_NAME =
  'Composer.CheckboxListItemBlock'

/** Slot inline content component name. */
export const COMPOSER_SLOT_INLINE_CONTENT_NAME = 'Composer.SlotInlineContent'

/** Inline query node component name. */
export const COMPOSER_INLINE_QUERY_NODE_NAME = 'Composer.InlineQueryNode'

/** Text node component name. */
export const COMPOSER_TEXT_NODE_NAME = 'Composer.TextNode'

/** Link node component name. */
export const COMPOSER_LINK_NODE_NAME = 'Composer.LinkNode'

/** Line break node component name. */
export const COMPOSER_LINE_BREAK_NODE_NAME = 'Composer.LineBreakNode'

/** Mention node component name. */
export const COMPOSER_MENTION_NODE_NAME = 'Composer.MentionNode'
