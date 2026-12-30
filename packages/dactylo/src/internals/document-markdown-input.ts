import {
  createBulletListItemBlock,
  createCheckboxListItemBlock,
  createDividerBlock,
  createHeadingBlock,
  createNumberedListItemBlock,
  createParagraphBlock,
  createQuoteBlock,
} from './blocks'
import type { Block } from './blocks'
import {
  MARKDOWN_ALPHA_LIST_TOKEN_PATTERN,
  MARKDOWN_ATX_HEADING_PATTERN,
  MARKDOWN_BULLET_LIST_ITEM_PREFIX,
  MARKDOWN_CHECKBOX_LIST_ITEM_PATTERN,
  MARKDOWN_DECIMAL_LIST_TOKEN_PATTERN,
  MARKDOWN_DIVIDER_LINE_PATTERN,
  MARKDOWN_ESCAPABLE_CHARACTER_PATTERN,
  MARKDOWN_HARD_LINE_BREAK,
  MARKDOWN_INLINE_WRAP_PAIRS,
  MARKDOWN_LINK_DESTINATION_DOUBLE_QUOTED_PATTERN,
  MARKDOWN_LINK_DESTINATION_SINGLE_QUOTED_PATTERN,
  MARKDOWN_MARK_SHORTCUT_REQUIRED_CHAR_BEFORE_OPEN_DELIMITER,
  MARKDOWN_NUMBERED_LIST_ITEM_PATTERN,
  MARKDOWN_QUOTE_MARKER,
  MARKDOWN_QUOTE_PREFIX,
  MARKDOWN_SOFT_LINE_BREAK,
  PLAIN_TEXT_LINES_SPLIT_PATTERN,
  ROMAN_NUMERAL_TOKEN_PATTERN,
  ROMAN_SINGLE_LETTER,
} from './constants'
import {
  createLineBreakNode,
  createLinkNode,
  createTextNode,
} from './inline-nodes'
import type { InlineNode } from './inline-nodes'
import { createBaseMarks } from './marks'
import type { Marks } from './marks'
import { parseRomanIndex } from './numbered-list-marker'
import type { OperationsBuilderInitialMetadata } from './operations-builder'
import type { PosKey } from './position'
import { assertNever } from './utils'

/** Markdown input schema for {@link ParagraphBlock}. */
export interface ParagraphBlockMarkdownInput {
  readonly type: 'paragraph'

  /** Markdown content of the paragraph. */
  readonly content: string
}

/** Markdown input schema for {@link HeadingBlock}. */
export interface HeadingBlockMarkdownInput {
  readonly type: 'heading'

  /** Level of the heading. */
  readonly level: 1 | 2 | 3 | 4 | 5 | 6

  /** Markdown content of the heading. */
  readonly content: string
}

/** Markdown input schema for {@link QuoteBlock}. */
export interface QuoteBlockMarkdownInput {
  readonly type: 'quote'

  /** Markdown content of the quote. */
  readonly content: string
}

/** Markdown input schema for {@link BulletListItemBlock}. */
export interface BulletListItemBlockMarkdownInput {
  readonly type: 'bullet_list_item'

  /** Markdown content of the bullet list item. */
  readonly content: string
}

/** Markdown input schema for {@link NumberedListItemBlock}. */
export interface NumberedListItemBlockMarkdownInput {
  readonly type: 'numbered_list_item'

  /** Variant of the numbered list item. */
  readonly variant: 'default' | 'alpha' | 'roman'

  /** Marker numbering of the numbered list item. */
  readonly markerNumbering: string

  /** Markdown content of the numbered list item. */
  readonly content: string
}

/** Markdown input schema for {@link CheckboxListItemBlock}. */
export interface CheckboxListItemBlockMarkdownInput {
  readonly type: 'checkbox_list_item'

  /** Whether the checkbox list item is checked. */
  readonly checked: boolean

  /** Markdown content of the checkbox list item. */
  readonly content: string
}

/** Markdown input schema for {@link DividerBlock}. */
export interface DividerBlockMarkdownInput {
  readonly type: 'divider'
}

/**
 * `BlockMarkdownInput` is the block list produced when a markdown string is
 * provided as {@link Dactylo} `initialContent`.
 *
 * It's the inbound scan of `new Dactylo({ initialContent: '# Hello' })`:
 *  a list of typed blocks whose `content` is still raw markdown inlines.
 *  Dactylo then turns those inlines into live {@link InlineNode}s.
 *
 * It's not {@link DocumentState}, and it's not {@link DocumentJsonInput}.
 * JSON is the lossless seed (ids omitted, mentions, discussions, metadata).
 * Markdown is the convenience seed: a string people already have.
 *
 * ```md
 * markdown string
 *        │
 *        ▼
 * parseMarkdownStringToBlocksInput()   ← this type, as an array
 *   { type, content, … }
 *        │
 *        ▼
 * createBlockFromMarkdownInput()
 *   createInlineContentFromMarkdownInput()
 *   createParagraphBlock / createHeadingBlock / …
 *        │
 *        ▼
 * DocumentState / EditorContext   ← the in-memory source of truth
 * ```
 *
 * Dialect: inverse of {@link serializeDocumentToMarkdown}, plus `_italic_`
 * and `__bold__` on the way in. Export still writes `*` / `**`.
 *
 * | Construct              | In this markdown                         | After import                         |
 * |------------------------|------------------------------------------|--------------------------------------|
 * | ATX heading            | `#`–`######`                             | {@link HeadingBlock}                 |
 * | Paragraph              | everything else                          | {@link ParagraphBlock}               |
 * | Quote                  | `>` / `> `                               | {@link QuoteBlock}                   |
 * | Bullet                 | `- `                                     | {@link BulletListItemBlock}          |
 * | Numbered               | `1. ` / `a. ` / `i. `                    | {@link NumberedListItemBlock}        |
 * | Checkbox               | `- [ ] ` / `- [x] `                      | {@link CheckboxListItemBlock}        |
 * | Divider                | `---`                                    | {@link DividerBlock}                 |
 * | Marks                  | `*` `**` `_` `__` `~~` `` ` `` HTML      | {@link Marks} on text / links        |
 * | Link                   | `[text](url)`                            | {@link LinkNode}                     |
 * | Hard break             | `\\` + newline                           | {@link LineBreakNode}                |
 * | Mention, discussion    | not expressible                          | omitted — use JSON                   |
 *
 * Why does it exist?
 * 👉🏻 Without this scan, seeding from markdown would mean either asking
 * developers to hand-write {@link DocumentJsonInput}, or re-parsing the
 * string on every keystroke. One pass at init is enough.
 *
 * Empty / whitespace-only markdown yields no blocks: the engine then starts
 * from a single empty paragraph, same as omitting `initialContent`.
 *
 * Nested blocks (`parentId / children`) are not supported yet.
 *
 * @example
 * ```ts
 * parseMarkdownStringToBlocksInput('# Hello\n\n**World**')
 * // [
 * //   { type: 'heading', level: 1, content: 'Hello' },
 * //   { type: 'paragraph', content: '**World**' },
 * // ]
 * ```
 */
export type BlockMarkdownInput =
  | ParagraphBlockMarkdownInput
  | HeadingBlockMarkdownInput
  | QuoteBlockMarkdownInput
  | BulletListItemBlockMarkdownInput
  | NumberedListItemBlockMarkdownInput
  | CheckboxListItemBlockMarkdownInput
  | DividerBlockMarkdownInput

/** A consumed run of markdown lines and the index after it. */
export interface LineBlock {
  readonly content: string
  readonly next: number
}

/** Consumes indented continuation lines of a list item. */
export function takeIndent(opts: {
  lines: string[]
  start: number
  prefixWidth: number
  first: string
}): LineBlock {
  const { lines, start, prefixWidth, first } = opts

  let content = first
  let index = start + 1
  const indent = ' '.repeat(prefixWidth)

  while (index < lines.length) {
    const line = lines[index]
    if (line === undefined || !line.startsWith(indent)) {
      break
    }

    content += `\n${line.slice(prefixWidth)}`
    index += 1
  }

  return { content, next: index }
}

/** Consumes consecutive quote lines (`>` / `> `). */
export function takeQuote(opts: { lines: string[]; start: number }): LineBlock {
  const { lines, start } = opts

  const parts: string[] = []
  let index = start

  while (index < lines.length) {
    const line = lines[index]
    if (line === undefined) {
      break
    }

    if (line === MARKDOWN_QUOTE_MARKER) {
      parts.push('')
      index += 1
      continue
    }

    if (line.startsWith(MARKDOWN_QUOTE_PREFIX)) {
      parts.push(line.slice(MARKDOWN_QUOTE_PREFIX.length))
      index += 1
      continue
    }

    if (line.startsWith(MARKDOWN_QUOTE_MARKER)) {
      parts.push(line.slice(MARKDOWN_QUOTE_MARKER.length))
      index += 1
      continue
    }

    break
  }

  return { content: parts.join('\n'), next: index }
}

/** Whether `line` opens a block other than a paragraph. */
export function isMarkdownBlockStart(line: string): boolean {
  return (
    MARKDOWN_ATX_HEADING_PATTERN.test(line) ||
    MARKDOWN_DIVIDER_LINE_PATTERN.test(line) ||
    MARKDOWN_CHECKBOX_LIST_ITEM_PATTERN.test(line) ||
    line.startsWith(MARKDOWN_BULLET_LIST_ITEM_PREFIX) ||
    line.startsWith(MARKDOWN_QUOTE_PREFIX) ||
    line === MARKDOWN_QUOTE_MARKER ||
    MARKDOWN_NUMBERED_LIST_ITEM_PATTERN.test(line)
  )
}

/** Consumes paragraph lines until a blank line or a new block start. */
export function takeParagraph(opts: {
  lines: string[]
  start: number
}): LineBlock {
  const { lines, start } = opts

  const parts: string[] = []
  let index = start

  while (index < lines.length) {
    const line = lines[index]
    if (line === undefined || line.length <= 0) {
      break
    }

    if (
      index > start &&
      isMarkdownBlockStart(line) &&
      !parts.at(-1)?.endsWith('\\')
    ) {
      break
    }

    parts.push(line)
    index += 1
  }

  return { content: parts.join('\n'), next: index }
}

/** Parses a numbered list marker token into `markerNumbering` and `variant`. */
export function parseNumberedListMarker(token: string): {
  readonly markerNumbering: string
  readonly variant: NumberedListItemBlockMarkdownInput['variant']
} | null {
  if (MARKDOWN_DECIMAL_LIST_TOKEN_PATTERN.test(token)) {
    if (Number(token) <= 0) {
      return null
    }

    return { markerNumbering: `${token}.`, variant: 'default' }
  }

  if (ROMAN_NUMERAL_TOKEN_PATTERN.test(token)) {
    const roman = parseRomanIndex(token)
    if (
      roman !== null &&
      (token.length > 1 || ROMAN_SINGLE_LETTER.has(token))
    ) {
      return { markerNumbering: `${token}.`, variant: 'roman' }
    }
  }

  if (MARKDOWN_ALPHA_LIST_TOKEN_PATTERN.test(token)) {
    return { markerNumbering: `${token}.`, variant: 'alpha' }
  }

  return null
}

/**
 * Splits a markdown string into {@link BlockMarkdownInput} blocks.
 * Inline marks stay as raw `content` strings until {@link createInlineContentFromMarkdownInput}.
 */
export function parseMarkdownStringToBlocksInput(
  markdown: string,
): BlockMarkdownInput[] {
  const source = markdown.replaceAll(
    MARKDOWN_SOFT_LINE_BREAK,
    MARKDOWN_HARD_LINE_BREAK,
  )

  if (source.length <= 0) {
    return []
  }

  const lines = source.split(PLAIN_TEXT_LINES_SPLIT_PATTERN)
  const blocks: BlockMarkdownInput[] = []

  let index = 0

  while (index < lines.length) {
    const line = lines[index]
    if (line === undefined || line.length <= 0) {
      index += 1
      continue
    }

    const atxHeading = MARKDOWN_ATX_HEADING_PATTERN.exec(line)
    if (atxHeading && atxHeading.groups !== undefined) {
      const { level } = atxHeading.groups
      if (level !== undefined) {
        blocks.push({
          type: 'heading',
          level: level.length as 1 | 2 | 3 | 4 | 5 | 6,
          content: atxHeading.groups.content ?? '',
        })

        index += 1
        continue
      }
    }

    const dividerLine = MARKDOWN_DIVIDER_LINE_PATTERN.exec(line)
    if (dividerLine) {
      blocks.push({ type: 'divider' })

      index += 1
      continue
    }

    const checkbox = MARKDOWN_CHECKBOX_LIST_ITEM_PATTERN.exec(line)
    if (checkbox && checkbox.groups !== undefined) {
      const prefix = `- [${checkbox.groups.marker ?? ' '}] `
      const taken = takeIndent({
        lines,
        start: index,
        prefixWidth: prefix.length,
        first: checkbox.groups.content ?? '',
      })

      blocks.push({
        type: 'checkbox_list_item',
        checked: checkbox.groups.marker !== ' ',
        content: taken.content,
      })

      index = taken.next
      continue
    }

    if (line.startsWith(MARKDOWN_BULLET_LIST_ITEM_PREFIX)) {
      const taken = takeIndent({
        lines,
        start: index,
        prefixWidth: MARKDOWN_BULLET_LIST_ITEM_PREFIX.length,
        first: line.slice(MARKDOWN_BULLET_LIST_ITEM_PREFIX.length),
      })

      blocks.push({
        type: 'bullet_list_item',
        content: taken.content,
      })

      index = taken.next
      continue
    }

    if (
      line.startsWith(MARKDOWN_QUOTE_PREFIX) ||
      line.startsWith(MARKDOWN_QUOTE_MARKER)
    ) {
      const taken = takeQuote({ lines, start: index })

      blocks.push({
        type: 'quote',
        content: taken.content,
      })

      index = taken.next
      continue
    }

    const numbered = MARKDOWN_NUMBERED_LIST_ITEM_PATTERN.exec(line)
    if (numbered && numbered.groups !== undefined) {
      const { token } = numbered.groups
      if (token !== undefined) {
        const parsed = parseNumberedListMarker(token)
        if (parsed !== null) {
          const taken = takeIndent({
            lines,
            start: index,
            prefixWidth: `${token}. `.length,
            first: numbered.groups.content ?? '',
          })

          blocks.push({
            type: 'numbered_list_item',
            variant: parsed.variant,
            markerNumbering: parsed.markerNumbering,
            content: taken.content,
          })

          index = taken.next
          continue
        }
      }
    }

    const taken = takeParagraph({ lines, start: index })

    blocks.push({
      type: 'paragraph',
      content: taken.content,
    })

    index = taken.next
  }

  return blocks
}

/** Reads a CommonMark code span starting at `start`, or `null`. */
export function readCodeSpan(
  source: string,
  start: number,
): { readonly text: string; readonly next: number } | null {
  let ticks = 0

  while (source[start + ticks] === '`') {
    ticks += 1
  }

  if (ticks === 0) {
    return null
  }

  const fence = '`'.repeat(ticks)
  const close = source.indexOf(fence, start + ticks)
  if (close === -1) {
    return null
  }

  let text = source.slice(start + ticks, close)
  if (text.startsWith(' ') && text.endsWith(' ') && text.trim().length > 0) {
    text = text.slice(1, -1)
  }

  return { next: close + ticks, text }
}

/** Splits a markdown link destination into `href` and optional `title`. */
export function parseLinkDestination(dest: string): {
  readonly href: string
  readonly title: string
} {
  const watched = dest.trim()
  const titled =
    MARKDOWN_LINK_DESTINATION_DOUBLE_QUOTED_PATTERN.exec(watched) ??
    MARKDOWN_LINK_DESTINATION_SINGLE_QUOTED_PATTERN.exec(watched)

  let href = titled?.groups?.href ?? watched
  const title = (titled?.groups?.title ?? '').replaceAll('\\"', '"')

  if (href.startsWith('<') && href.endsWith('>')) {
    href = href.slice(1, -1)
  }

  return { href, title }
}

export function flattenLinkInlines(nodes: readonly InlineNode[]): {
  readonly text: string
  readonly marks: Marks
} {
  let text = ''
  let marks = createBaseMarks()

  for (const node of nodes) {
    if (node.__type === 'text' || node.__type === 'link') {
      if (text.length === 0 && node.__type === 'text') {
        marks = { ...node.marks }
      }
      text += node.text
    }
  }

  return { marks, text }
}

export function findMatching(
  source: string,
  start: number,
  open: string,
  close: string,
): number {
  let depth = 0
  let i = start

  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source.startsWith(open, i)) {
      depth += 1
      i += open.length
      continue
    }
    if (source.startsWith(close, i)) {
      depth -= 1
      if (depth === 0) {
        return i
      }
      i += close.length
      continue
    }
    i += 1
  }

  return -1
}

/** Reads `[text](url)` starting at `start`, or `null`. */
export function readLinkSpan(
  source: string,
  start: number,
): {
  readonly inner: string
  readonly dest: string
  readonly next: number
} | null {
  const endText = findMatching(source, start, '[', ']')
  if (endText < 0 || source[endText + 1] !== '(') {
    return null
  }

  const endUrl = findMatching(source, endText + 1, '(', ')')
  if (endUrl < 0) {
    return null
  }

  return {
    dest: source.slice(endText + 2, endUrl),
    inner: source.slice(start + 1, endText),
    next: endUrl + 1,
  }
}

/** Same boundary as live `_` / `__` shortcuts: start of string or whitespace. */
export function canOpenUnderscore(source: string, index: number): boolean {
  if (index === 0) {
    return true
  }
  const prev = source[index - 1]
  return (
    prev !== undefined &&
    MARKDOWN_MARK_SHORTCUT_REQUIRED_CHAR_BEFORE_OPEN_DELIMITER.test(prev)
  )
}

/** Finds the next occurrence of `token` in `source` starting at `from`, or `-1`. */
export function findToken(source: string, from: number, token: string): number {
  let i = from
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source.startsWith(token, i)) {
      return i
    }
    i += 1
  }
  return -1
}

/** Reads a mark wrap (`**`, `_`, `~~`, `<u>`, …) starting at `start`, or `null`. */
export function readWrapped(
  source: string,
  start: number,
): {
  readonly inner: string
  readonly marks: Partial<Marks>
  readonly next: number
} | null {
  for (const pair of MARKDOWN_INLINE_WRAP_PAIRS) {
    if (!source.startsWith(pair.open, start)) {
      continue
    }
    if (pair.underscore && !canOpenUnderscore(source, start)) {
      continue
    }

    const closeAt = findToken(source, start + pair.open.length, pair.close)
    if (closeAt < 0 || closeAt === start + pair.open.length) {
      continue
    }

    return {
      inner: source.slice(start + pair.open.length, closeAt),
      marks: pair.marks,
      next: closeAt + pair.close.length,
    }
  }

  return null
}

/** Merges `base` and `extra` marks, handling code mark conflicts. */
export function mergeMarks(base: Marks, extra: Partial<Marks>): Marks {
  if (extra.code === true || base.code) {
    return { ...createBaseMarks(), code: true }
  }
  return { ...base, ...extra }
}

/** Applies `extra` marks to `node`, handling code mark conflicts. */
export function applyMarks(
  node: InlineNode,
  extra: Partial<Marks>,
  opts: { initialMetadata: OperationsBuilderInitialMetadata },
): InlineNode {
  if (node.__type === 'line_break' || node.__type === 'mention') {
    return node
  }

  const marks = mergeMarks(node.marks, extra)
  if (node.__type === 'link') {
    return createLinkNode({
      marks,
      metadata: opts.initialMetadata.link,
      text: node.text,
      url: node.url,
    })
  }

  return createTextNode({
    marks,
    metadata: opts.initialMetadata.text,
    text: node.text,
  })
}

/**
 * Builds {@link InlineNode}s from a block's markdown `content`.
 * Mentions cannot be expressed in markdown and are never produced.
 */
export function createInlineContentFromMarkdownInput(
  source: string,
  opts: { initialMetadata: OperationsBuilderInitialMetadata },
): InlineNode[] {
  let index = 0
  let text = ''

  const baseMarks = createBaseMarks()
  const nodes: InlineNode[] = []

  const flush = (): void => {
    if (text.length <= 0) {
      return
    }

    nodes.push(
      createTextNode({
        marks: { ...baseMarks },
        metadata: opts.initialMetadata.text,
        text,
      }),
    )
    text = ''
  }

  while (index < source.length) {
    if (source.startsWith(MARKDOWN_HARD_LINE_BREAK, index)) {
      flush()
      nodes.push(
        createLineBreakNode({ metadata: opts.initialMetadata.lineBreak }),
      )
      index += MARKDOWN_HARD_LINE_BREAK.length
      continue
    }

    if (
      source[index] === '\\' &&
      MARKDOWN_ESCAPABLE_CHARACTER_PATTERN.test(source[index + 1] ?? '')
    ) {
      text += source[index + 1]
      index += 2
      continue
    }

    if (source[index] === '`') {
      const span = readCodeSpan(source, index)
      if (span !== null) {
        flush()

        nodes.push(
          createTextNode({
            marks: { ...baseMarks, code: true },
            metadata: opts.initialMetadata.text,
            text: span.text,
          }),
        )

        index = span.next
        continue
      }
    }

    if (source[index] === '[') {
      const span = readLinkSpan(source, index)
      if (span !== null) {
        flush()

        const inner = createInlineContentFromMarkdownInput(span.inner, opts)
        const { href, title } = parseLinkDestination(span.dest)
        const { text: linkText, marks } = flattenLinkInlines(inner)

        nodes.push(
          createLinkNode({
            marks,
            metadata: opts.initialMetadata.link,
            text: linkText,
            url: { href, title },
          }),
        )

        index = span.next
        continue
      }
    }

    const wrapped = readWrapped(source, index)
    if (wrapped !== null) {
      flush()

      for (const node of createInlineContentFromMarkdownInput(
        wrapped.inner,
        opts,
      )) {
        nodes.push(applyMarks(node, wrapped.marks, opts))
      }

      index = wrapped.next
      continue
    }

    text += source[index]
    index += 1
  }

  flush()

  /**
   * Invariant UX:
   * Every block with inline content must have at least one {@link TextNode}
   * with an empty-text string like we do when we create an empty document.
   */
  if (nodes.length <= 0) {
    nodes.push(
      createTextNode({
        marks: { ...baseMarks },
        metadata: opts.initialMetadata.text,
        text: '',
      }),
    )
  }

  return nodes
}

/**
 * Builds a {@link Block} from Markdown at the given {@link PosKey}.
 * Nested blocks are not supported yet.
 */
export function createBlockFromMarkdownInput(
  input: BlockMarkdownInput,
  posKey: PosKey,
  opts: { initialMetadata: OperationsBuilderInitialMetadata },
): Block {
  const { type } = input

  switch (type) {
    case 'paragraph': {
      return createParagraphBlock({
        content: createInlineContentFromMarkdownInput(input.content, opts),
        metadata: opts.initialMetadata.paragraph,
        posKey,
      })
    }
    case 'quote': {
      return createQuoteBlock({
        content: createInlineContentFromMarkdownInput(input.content, opts),
        metadata: opts.initialMetadata.quote,
        posKey,
      })
    }
    case 'heading': {
      return createHeadingBlock({
        content: createInlineContentFromMarkdownInput(input.content, opts),
        level: input.level,
        metadata: opts.initialMetadata.heading,
        posKey,
      })
    }
    case 'bullet_list_item': {
      return createBulletListItemBlock({
        content: createInlineContentFromMarkdownInput(input.content, opts),
        metadata: opts.initialMetadata.bulletedList,
        posKey,
      })
    }
    case 'numbered_list_item': {
      return createNumberedListItemBlock({
        content: createInlineContentFromMarkdownInput(input.content, opts),
        markerNumbering: input.markerNumbering,
        metadata: opts.initialMetadata.numberedList,
        posKey,
        variant: input.variant,
      })
    }
    case 'checkbox_list_item': {
      return createCheckboxListItemBlock({
        content: createInlineContentFromMarkdownInput(input.content, opts),
        metadata: opts.initialMetadata.checkboxList,
        posKey,
        checked: input.checked,
      })
    }
    case 'divider': {
      return createDividerBlock({
        metadata: opts.initialMetadata.divider,
        posKey,
      })
    }
    default: {
      assertNever(type, {
        hint: 'DocumentMarkdown/createBlockFromMarkdownInput',
      })
    }
  }
}
