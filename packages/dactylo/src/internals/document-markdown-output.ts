import { isBlockWithInlineContent } from './blocks'
import type { Block } from './blocks'
import {
  MARKDOWN_HARD_LINE_BREAK,
  MARKDOWN_INLINE_ESCAPE_PATTERN,
  MARKDOWN_PARAGRAPH_LINE_START_PATTERN,
} from './constants'
import type { DocumentState } from './document'
import { isMentionNode } from './inline-nodes'
import type { InlineNode, LinkNode, MentionNode } from './inline-nodes'
import type { Marks } from './marks'
import { mentionsTextResolver } from './resolve-mentions-text'
import type { ResolveMentionsTextCallback } from './resolve-mentions-text'
import { assertNever } from './utils'
/**
 * Identity cache when serializing a {@link DocumentState} to markdown string.
 *
 * {@link DocumentState} is immutable: an unchanged {@link Block} keeps the same
 * object reference after a transaction. Caching markdown by that identity means
 * a single keystroke re-serializes one node, not the whole document.
 *
 * WeakMaps do not pin old blocks; GC collects markdown for blocks that left the tree.
 *
 * Mention display names are not part of {@link DocumentState}. When
 * `resolveMentionsText` actually resolves ids, block / mention / document
 * caches are skipped so a rename in the host app cannot serve a stale string.
 */
export interface DocumentMarkdownExportCache {
  /** Last {@link DocumentState} that produced {@link markdown}. */
  state: DocumentState | null

  /** Last serialized document, reused when `state` is unchanged. */
  markdown: string | null

  /** Per-block markdown, keyed by live block identity. */
  readonly blocks: WeakMap<Block, string>

  /** Per-node markdown, keyed by live inline-node identity. */
  readonly nodes: WeakMap<InlineNode, string>
}

/** Creates an empty {@link DocumentMarkdownExportCache}. */
export function createDocumentMarkdownExportCache(): DocumentMarkdownExportCache {
  return {
    blocks: new WeakMap(),
    markdown: null,
    nodes: new WeakMap(),
    state: null,
  }
}

/** Options for per-node / per-block markdown serialization. */
export interface MarkdownSerializeOptions {
  /** Mention character to use for mentions. */
  readonly mentionCharacter: string
  /**
   * Resolved mention display text, keyed by `entity.id`.
   * Defaults to `{}`.
   */
  readonly mentionsText?: Readonly<Record<string, string>>

  /**
   * When false, skip WeakMap get/set for mention nodes and for blocks.
   * Used when mention names came from `resolveMentionsText`.
   */
  readonly reuseStructuralCache?: boolean
}

/** Context for per-node / per-block markdown serialization. */
export interface MarkdownSerializeContext {
  /** Mention character to use for mentions. */
  readonly mentionCharacter: string

  /** Identity cache when serializing a {@link DocumentState} to markdown string. */
  readonly cache: DocumentMarkdownExportCache

  /** Resolved mention display text, keyed by `entity.id`. */
  readonly mentionsText: Readonly<Record<string, string>>

  /**
   * When false, skip WeakMap get/set for mention nodes and for blocks.
   * Used when mention names came from `resolveMentionsText`.
   */
  readonly reuseStructuralCache: boolean
}

/** Creates a {@link MarkdownSerializeContext}. */
export function toMarkdownSerializeContext(
  cache: DocumentMarkdownExportCache,
  options?: MarkdownSerializeOptions,
): MarkdownSerializeContext {
  return {
    cache,
    mentionCharacter: options?.mentionCharacter ?? '',
    mentionsText: options?.mentionsText ?? {},
    reuseStructuralCache: options?.reuseStructuralCache ?? true,
  }
}

/** Escapes inline markdown punctuation. */
export function escapeMarkdownInline(text: string): string {
  return text.replace(
    MARKDOWN_INLINE_ESCAPE_PATTERN,
    (character) => `\\${character}`,
  )
}

/** Escapes paragraph line starts that `CommonMark` would parse as a different block. */
export function escapeMarkdownParagraphLineStart(text: string): string {
  if (text.length === 0) {
    return text
  }

  return text
    .split('\n')
    .map((line) =>
      MARKDOWN_PARAGRAPH_LINE_START_PATTERN.test(line) ? `\\${line}` : line,
    )
    .join('\n')
}

/** Escapes a link destination. */
export function escapeMarkdownLinkDestination(href: string): string {
  if (/[\s()<>]/u.test(href)) {
    return `<${href.replaceAll(/[<>]/gu, '')}>`
  }

  return href
}

/** Escapes a link text. */
export function escapeMarkdownLinkTitle(title: string): string {
  return title.replaceAll('"', '\\"')
}

/** `CommonMark` code span: extra backticks when the text contains backticks. */
export function wrapMarkdownCodeSpan(text: string): string {
  const runs = text.match(/`+/gu)
  const longest = runs === null ? 0 : Math.max(...runs.map((run) => run.length))

  const ticks = '`'.repeat(longest + 1)

  const pad =
    text.startsWith('`') ||
    text.endsWith('`') ||
    text.startsWith(' ') ||
    text.endsWith(' ')
      ? ' '
      : ''

  return `${ticks}${pad}${text}${pad}${ticks}`
}

/** Wraps text if a mark is enabled. */
export function wrapMarkdownIf(
  text: string,
  enabled: boolean,
  open: string,
  close = open,
): string {
  if (!enabled || text.length <= 0) {
    return text
  }

  return `${open}${text}${close}`
}

/** Serializes text with marks to markdown string. */
export function serializeTextWithMarks(
  text: string,
  marks: Readonly<Marks>,
): string {
  if (text.length <= 0) {
    return ''
  }

  if (marks.code) {
    return wrapMarkdownCodeSpan(text)
  }

  let markdownStr = escapeMarkdownInline(text)

  markdownStr = wrapMarkdownIf(markdownStr, marks.bold, '**', '**')
  markdownStr = wrapMarkdownIf(markdownStr, marks.italic, '*', '*')
  markdownStr = wrapMarkdownIf(markdownStr, marks.strikethrough, '~~', '~~')

  markdownStr = wrapMarkdownIf(markdownStr, marks.underline, '<u>', '</u>')
  markdownStr = wrapMarkdownIf(markdownStr, marks.subscript, '<sub>', '</sub>')
  markdownStr = wrapMarkdownIf(
    markdownStr,
    marks.superscript,
    '<sup>',
    '</sup>',
  )

  return markdownStr
}

/** Serializes a {@link LinkNode} to markdown string. */
export function serializeLinkNode(node: LinkNode): string {
  const text = serializeTextWithMarks(node.text, node.marks)
  if (text.length <= 0) {
    return ''
  }

  const destination = escapeMarkdownLinkDestination(node.url.href)
  if (node.url.title.length > 0) {
    return `[${text}](${destination} "${escapeMarkdownLinkTitle(node.url.title)}")`
  }

  return `[${text}](${destination})`
}

/** Serializes a {@link MentionNode} to markdown string. */
export function serializeMentionNode(
  node: MentionNode,
  ctx: MarkdownSerializeContext,
): string {
  return escapeMarkdownInline(
    ctx.mentionsText[node.entity.id] ??
      `${ctx.mentionCharacter}${node.entity.id}`,
  )
}

/**
 * Prefix the first line with `first`, later lines with `rest`.
 * Quotes pass `> ` for both; list items indent continuations so a hard break
 * does not become a second item.
 */
export function prefixMarkdownLines(
  text: string,
  first: string,
  rest: string,
): string {
  if (text.length <= 0) {
    return first.trimEnd()
  }

  const lines = text.split('\n')
  const [head, ...tail] = lines

  let markdown = `${first}${head ?? ''}`

  for (const line of tail) {
    markdown += `\n${rest}${line}`
  }

  return markdown
}

/** Whether the previous block is a tight list sibling of the next block. */
export function isTightListSibling(previous: Block, next: Block): boolean {
  return (
    previous.__type === next.__type &&
    (next.__type === 'bullet_list_item' ||
      next.__type === 'numbered_list_item' ||
      next.__type === 'checkbox_list_item')
  )
}

/** Serializes an {@link InlineNode} to markdown string. */
export function serializeInlineNodeWithContext(
  node: InlineNode,
  ctx: MarkdownSerializeContext,
): string {
  const cacheMentions = ctx.reuseStructuralCache || !isMentionNode(node)

  if (cacheMentions) {
    const cached = ctx.cache.nodes.get(node)
    if (cached !== undefined) {
      return cached
    }
  }

  const type = node.__type
  let markdown = ''

  switch (type) {
    case 'text': {
      markdown = serializeTextWithMarks(node.text, node.marks)
      break
    }
    case 'link': {
      markdown = serializeLinkNode(node)
      break
    }
    case 'line_break': {
      markdown = MARKDOWN_HARD_LINE_BREAK
      break
    }
    case 'mention': {
      markdown = serializeMentionNode(node, ctx)
      break
    }
    default: {
      assertNever(type, {
        hint: 'DocumentMarkdownOutput/serializeInlineNodeWithContext',
      })
    }
  }

  if (cacheMentions) {
    ctx.cache.nodes.set(node, markdown)
  }

  return markdown
}

/** Serializes a {@link BlockWithInlineContent}'s content to markdown string. */
export function serializeInlineContentWithContext(
  content: readonly InlineNode[],
  ctx: MarkdownSerializeContext,
): string {
  let markdown = ''
  for (const node of content) {
    markdown += serializeInlineNodeWithContext(node, ctx)
  }
  return markdown
}

/** Serializes a {@link Block} to markdown string. */
export function serializeBlockWithContext(
  block: Block,
  ctx: MarkdownSerializeContext,
): string {
  if (ctx.reuseStructuralCache) {
    const cached = ctx.cache.blocks.get(block)
    if (cached !== undefined) {
      return cached
    }
  }

  const inlines = isBlockWithInlineContent(block)
    ? serializeInlineContentWithContext(block.content, ctx)
    : ''

  const type = block.__type
  let markdown = ''

  switch (type) {
    case 'paragraph': {
      markdown = escapeMarkdownParagraphLineStart(inlines)
      break
    }
    case 'heading': {
      markdown =
        inlines.length === 0
          ? '#'.repeat(block.level)
          : `${'#'.repeat(block.level)} ${inlines}`
      break
    }
    case 'quote': {
      markdown = prefixMarkdownLines(inlines, '> ', '> ')
      break
    }
    case 'bullet_list_item': {
      markdown = prefixMarkdownLines(inlines, '- ', '  ')
      break
    }
    case 'numbered_list_item': {
      const marker = `${block.markerNumbering} `
      markdown = prefixMarkdownLines(inlines, marker, ' '.repeat(marker.length))
      break
    }
    case 'checkbox_list_item': {
      const marker = block.checked ? '- [x] ' : '- [ ] '
      markdown = prefixMarkdownLines(inlines, marker, ' '.repeat(marker.length))
      break
    }
    case 'divider': {
      markdown = '---'
      break
    }
    default: {
      assertNever(type, {
        hint: 'DocumentMarkdownOutput/serializeBlockToMarkdown',
      })
    }
  }

  if (ctx.reuseStructuralCache) {
    ctx.cache.blocks.set(block, markdown)
  }

  return markdown
}

/**
 * Serializes an {@link InlineNode} to markdown.
 * Reuses cached markdown when the live node identity did not change.
 */
export function serializeInlineNode(
  node: InlineNode,
  cache: DocumentMarkdownExportCache,
  options?: MarkdownSerializeOptions,
): string {
  return serializeInlineNodeWithContext(
    node,
    toMarkdownSerializeContext(cache, options),
  )
}

/**
 * Serializes a {@link Block} to markdown (no surrounding blank lines).
 */
export function serializeBlock(
  block: Block,
  cache: DocumentMarkdownExportCache,
  options?: MarkdownSerializeOptions,
): string {
  return serializeBlockWithContext(
    block,
    toMarkdownSerializeContext(cache, options),
  )
}

/**
 * Serializes a {@link DocumentState} to a CommonMark string.
 *
 * Efficiency:
 *  - Repeat call on the same state with no resolved mentions is O(1)
 *  - After a transaction, unchanged blocks hit the WeakMap (same object identity)
 *  - Work is O(K) for `K` changed blocks / nodes, plus O(n) to join the strings
 *  - `resolveMentionsText` runs at most once, with distinct entity ids
 */
export function serializeDocumentToMarkdown(
  state: DocumentState,
  cache: DocumentMarkdownExportCache,
  opts: {
    mentionCharacter: string
    resolveMentionsText?: ResolveMentionsTextCallback
  },
): string {
  const inlineNodes = [...state.blocks.values()].flatMap((block) =>
    isBlockWithInlineContent(block) ? block.content : [],
  )

  const mentionsText = mentionsTextResolver(
    inlineNodes,
    opts?.resolveMentionsText,
  )
  const reuseStructuralCache = Object.keys(mentionsText).length === 0

  if (
    reuseStructuralCache &&
    cache.state === state &&
    cache.markdown !== null
  ) {
    return cache.markdown
  }

  const ctx: MarkdownSerializeContext = {
    cache,
    mentionCharacter: opts.mentionCharacter,
    mentionsText,
    reuseStructuralCache,
  }

  const chunks: { block: Block; markdown: string }[] = []
  for (const blockId of state.blockOrderById) {
    const block = state.blocks.get(blockId)
    if (block === undefined) {
      continue
    }

    const markdown = serializeBlockWithContext(block, ctx)
    if (markdown.length === 0) {
      continue
    }

    chunks.push({ block, markdown })
  }

  let output = ''
  let previous: Block | null = null

  for (const chunk of chunks) {
    if (previous !== null) {
      output += isTightListSibling(previous, chunk.block) ? '\n' : '\n\n'
    }

    output += chunk.markdown
    previous = chunk.block
  }

  if (reuseStructuralCache) {
    cache.state = state
    cache.markdown = output
  }

  return output
}
