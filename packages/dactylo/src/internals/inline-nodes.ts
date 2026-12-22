/**
 * Catalog of all nodes supported by Dactylo.
 *
 * Nodes are the inline content tree (not a flat string with offsets) of a block.
 * Text is stored in text nodes: structural inline elements (soft line breaks, inline code spans, ...)
 *
 * By design, this content tree is kept lightweight as an inline sequence
 * oo give better mutation performances while staying memory-conscious.
 */

import type { LBNM, LNM, MNED, MNM, TNM } from './augmentation'
import { areDiscussionsEqual } from './inline-discussions'
import type { InlineDiscussion } from './inline-discussions'
import { createBaseMarks, isMarksEqual } from './marks'
import type { Marks } from './marks'
import { generateRandomId } from './random-id'
import { sanitizeLinkHref } from './sanitize-link'
import { sanitizeText } from './sanitize-text'
import type { Brand, Metadata } from './types'
import { assertNever } from './utils'

/**
 * Brand type for node unique IDs.
 *
 * @example
 * ```txt
 * nd_1234567890
 * ```
 */
export type NodeId = Brand<`nd_${string}`, 'NodeId'>

/** Base interface to implement by all existing nodes in Dactylo. */
export interface INode<M extends Metadata = Metadata> {
  /** Unique identifier for the node. */
  readonly id: NodeId

  /** When the node was created.  */
  readonly createdAt: Date

  /** When the node was last updated. */
  readonly updatedAt: Date | null

  /**
   * Custom metadata defined by developers.
   * Useful to store data inside a node to use outside Dactylo itself.
   */
  readonly metadata: M
}

/** Inline nodes that can own inline discussions. */
export interface DiscussableNode<
  M extends Metadata = Metadata,
> extends INode<M> {
  /** Inline discussions sitting on the node. */
  readonly discussions: readonly InlineDiscussion[]
}

/** Node representing a text -- default node type. */
export interface TextNode extends DiscussableNode<TNM> {
  readonly __type: 'text'

  /** Text content of the node. */
  readonly text: string

  /** Marks decorating the text content */
  readonly marks: Readonly<Marks>
}

/** Node representing a link. */
export interface LinkNode extends DiscussableNode<LNM> {
  readonly __type: 'link'

  /** URL of the link. */
  readonly url: {
    /** Href of the link. */
    readonly href: string

    /** Title of the link. */
    readonly title: string
  }

  /** Text content of the node. */
  readonly text: string

  /** Marks decorating the text content */
  readonly marks: Readonly<Marks>
}

/**
 * Brand type for mention unique IDs.
 *
 * @example
 * ```txt
 * mn_1234567890
 * ```
 */
export type MentionUID = Brand<`mn_${string}`, 'MentionUID'>

/** Node representing a mention. */
export interface MentionNode extends DiscussableNode<MNM> {
  readonly __type: 'mention'

  /**
   * Unique identifier for the mention occurrence.
   * 👉🏻 Extra identifier to reference the mention occurrence in the document
   * and make other operations like extracting the mention with its context easier.
   */
  readonly uid: MentionUID

  /** Entity related to the mention. */
  readonly entity: {
    /**
     * Developer-provided ID referencing the mention's entity in the code.
     * 👉🏻 For example it can reference a user id, a team id, a page id, …
     */
    readonly id: string

    /**
     * Developer-provided additional JSON structured data to store with the mention's entity.
     * When `MNED` augmented type is never defined in developers' config,
     * this property should be set to `{}`.
     */
    readonly data: MNED
  }
}

/** Node representing a like break (soft break, shift+enter) inside a block. */
export interface LineBreakNode extends INode<LBNM> {
  readonly __type: 'line_break'
}

/** Discriminated union of inline nodes supported by {@link Dactylo} */
export type InlineNode = TextNode | LinkNode | LineBreakNode | MentionNode

/** Allowed nodes with editable text.*/
export type InlineNodeWithEditableText = TextNode | LinkNode

/** Allowed nodes with editable text and discussable nodes. */
export type DiscussableInlineNode = TextNode | LinkNode | MentionNode

/** Generates a 24 characters long unique node ID. */
export function generateNodeId(): NodeId {
  return `nd_${generateRandomId(21)}` as NodeId
}

/** Generates a 24 characters long unique mention occurrence ID. */
export function generateMentionUID(): MentionUID {
  return `mn_${generateRandomId(21)}` as MentionUID
}

/** Whether the value is a {@link MentionUID}. */
export function isMentionUID(value: string): value is MentionUID {
  return value.startsWith('mn_') && value.length === 24
}

/**
 * Creates a {@link TextNode}.
 * By default, it sanitizes the text at creation time.
 */
export function createTextNode(opts: {
  text: string
  metadata?: TNM
  marks?: Marks
  discussions?: InlineDiscussion[]
  createdAt?: Date
  updatedAt?: Date | null
}): TextNode {
  return {
    __type: 'text',
    createdAt: opts.createdAt ?? new Date(),
    id: generateNodeId(),
    marks: opts.marks ?? createBaseMarks(),
    metadata: (opts.metadata ?? {}) as TNM,
    text: sanitizeText(opts.text),
    discussions: opts.discussions ?? [],
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the node is a text node. */
export function isTextNode(node: InlineNode): node is TextNode {
  return node.__type === 'text'
}

/** Creates a {@link LineBreakNode}.  */
export function createLineBreakNode(
  opts: {
    metadata?: LBNM
    createdAt?: Date
    updatedAt?: Date | null
  } = {},
): LineBreakNode {
  return {
    __type: 'line_break',
    createdAt: opts.createdAt ?? new Date(),
    id: generateNodeId(),
    metadata: (opts.metadata ?? {}) as LBNM,
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the node is a line break node. */
export function isLineBreakNode(node: InlineNode): node is LineBreakNode {
  return node.__type === 'line_break'
}

/** Creates a {@link LinkNode}.
 * By default, it sanitizes the text, href, and title at creation time.
 */
export function createLinkNode(opts: {
  url: {
    href: string
    title: string
  }
  metadata?: LNM
  text: string
  marks?: Marks
  discussions?: InlineDiscussion[]
  createdAt?: Date
  updatedAt?: Date | null
}): LinkNode {
  return {
    __type: 'link',
    createdAt: opts.createdAt ?? new Date(),
    id: generateNodeId(),
    marks: opts.marks ?? createBaseMarks(),
    metadata: (opts.metadata ?? {}) as LNM,
    text: sanitizeText(opts.text),
    url: {
      href: sanitizeLinkHref(opts.url.href),
      title: sanitizeText(opts.url.title),
    },
    discussions: opts.discussions ?? [],
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the node is a link node. */
export function isLinkNode(node: InlineNode): node is LinkNode {
  return node.__type === 'link'
}

/** Creates a {@link MentionNode}. */
export function createMentionNode(opts: {
  entity: {
    id: string
    data: MNED
  }
  metadata?: MNM
  discussions?: InlineDiscussion[]
  createdAt?: Date
  updatedAt?: Date | null
  uid?: MentionUID
}): MentionNode {
  return {
    __type: 'mention',
    createdAt: opts.createdAt ?? new Date(),
    entity: {
      data: opts.entity.data,
      id: opts.entity.id,
    },
    discussions: opts.discussions ?? [],
    id: generateNodeId(),
    metadata: (opts.metadata ?? {}) as MNM,
    uid: opts.uid ?? generateMentionUID(),
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the node is a mention node. */
export function isMentionNode(node: InlineNode): node is MentionNode {
  return node.__type === 'mention'
}

/** Whether the node is an editable text node or a link node. */
export function isInlineNodeWithEditableText(
  node: InlineNode,
): node is InlineNodeWithEditableText {
  return isTextNode(node) || isLinkNode(node)
}

/** Whether the node is a discussable node. */
export function isDiscussableInlineNode(
  node: InlineNode,
): node is DiscussableInlineNode {
  return isTextNode(node) || isLinkNode(node) || isMentionNode(node)
}

/**
 * Gets the text of a {@link DiscussableInlineNode}.
 * For {@link MentionNode}, the text is resolved from resolvers
 * provided by the developers
 */
export function getDiscussableInlineNodeText(
  node: DiscussableInlineNode,
  mentionCharacter: string,
  resolvedMentionsTexts: Readonly<Record<string, string>>,
): string {
  if (isMentionNode(node)) {
    return (
      resolvedMentionsTexts[node.entity.id] ??
      `${mentionCharacter}${node.entity.id}`
    )
  }
  return node.text
}

/** Clones an inline node by copying properties and creating a new identity. */
export function cloneInlineNode(node: InlineNode): InlineNode {
  if (isMentionNode(node)) {
    return {
      ...node,
      createdAt: new Date(),
      id: generateNodeId(),
      uid: generateMentionUID(),
      updatedAt: null,
    }
  }

  return {
    ...node,
    createdAt: new Date(),
    id: generateNodeId(),
    updatedAt: null,
  }
}

/**
 * Empty editable inline used as a mark-toggle typing runway.
 * Not a block placeholder: callers must keep the sole node of a block.
 */
export function isEmptyEditableRunway(node: InlineNode): boolean {
  return isInlineNodeWithEditableText(node) && node.text.length === 0
}

/**
 * Whether the node is a caret atom.
 * {@link LineBreakNode} and {@link MentionNode} are considered as caret atoms
 * as they need to live before a canonical text node node.
 */
export function isCaretAtom(
  node: InlineNode,
): node is LineBreakNode | MentionNode {
  return isLineBreakNode(node) || isMentionNode(node)
}

/** Collects trailing empty runways, never the first remaining node of the block. */
export function collectTrailingEmptyRunways(
  content: readonly InlineNode[],
): InlineNode[] {
  const collected: InlineNode[] = []

  for (let i = content.length - 1; i >= 1; i -= 1) {
    const node = content[i]
    if (!node || !isEmptyEditableRunway(node)) {
      break
    }

    collected.unshift(node)
  }

  return collected
}

/** Collects leading empty runways, never the last remaining node of the block. */
export function collectLeadingEmptyRunways(
  content: readonly InlineNode[],
): InlineNode[] {
  const collected: InlineNode[] = []
  const lastIndex = content.length - 1

  for (let i = 0; i < lastIndex; i += 1) {
    const node = content[i]
    if (!node || !isEmptyEditableRunway(node)) {
      break
    }

    collected.push(node)
  }

  return collected
}

/** Creates a new inline node with editable text from an existing inline node. */
export function createFromInlineWithEditableText(
  node: InlineNodeWithEditableText,
  opts: {
    marks?: Marks
    metadata?: Metadata
    text?: string
    discussions?: InlineDiscussion[]
  },
): InlineNodeWithEditableText {
  const type = node.__type
  switch (type) {
    case 'text': {
      return createTextNode({
        marks: opts.marks ?? node.marks,
        metadata: opts.metadata ?? node.metadata,
        text: opts.text ?? node.text,
        discussions: opts.discussions ?? [...node.discussions],
      })
    }
    case 'link': {
      return createLinkNode({
        marks: opts.marks ?? node.marks,
        metadata: opts.metadata ?? node.metadata,
        text: opts.text ?? node.text,
        discussions: opts.discussions ?? [...node.discussions],
        url: node.url,
      })
    }
    default: {
      assertNever(node, {
        hint: 'InlineNode/createFromInlineWithEditableText',
      })
    }
  }
}

/** Returns a shallow copy of an inline node with a fresh `updatedAt` timestamp. */
export function touchInlineNode<N extends InlineNode>(node: N): N {
  return { ...node, updatedAt: new Date() }
}

/** Returns the text length of an inline node. */
export function getInlineNodeTextLength(node: InlineNode): number {
  const type = node.__type
  switch (type) {
    case 'text':
    case 'link': {
      return node.text.length
    }
    /**
     * Invariant UX:
     *  Mentions are customers rendered text, as {@link Dactylo}
     *  is responsible for rendering content of a mention.
     */
    case 'mention':
    case 'line_break': {
      return 0
    }
    default: {
      assertNever(type, { hint: 'InlineNode/getInlineNodeTextLength' })
    }
  }
}

/** Whether the inline content has no stored text characters. */
export function isInlineContentTextEmpty(
  content: readonly InlineNode[],
): boolean {
  for (const node of content) {
    if (getInlineNodeTextLength(node) > 0) {
      return false
    }
  }

  return true
}

/**
 * Whether inline content has no inserted text and no structural inlines.
 *
 * Spaces count as content. Mentions and line breaks also count as content.
 *
 * Use this for placeholder / `data-empty` / `isWithEmptyInlineContent`.
 * List/quote-exit "looks empty" checks should use {@link isInlineContentWithoutVisibleText}.
 */
export function isInlineContentEmpty(content: readonly InlineNode[]): boolean {
  for (const node of content) {
    switch (node.__type) {
      case 'text':
      case 'link': {
        if (node.text.length > 0) {
          return false
        }
        break
      }
      case 'mention':
      case 'line_break': {
        return false
      }
      default: {
        assertNever(node, { hint: 'InlineNode/isInlineContentEmpty' })
      }
    }
  }

  return true
}

/** Whether editable text has no user-visible characters (empty or whitespace only). */
export function isEditableTextWithoutVisibleCharacters(text: string): boolean {
  if (text.length === 0) {
    return true
  }
  return !/\S/u.test(text)
}

/**
 * Whether inline content has no user-visible text.
 *
 * Whitespace-only editable text is treated as empty. Mentions and line breaks
 * count as visible. Use this for list/quote-exit that cares how the block looks.
 *
 * Placeholder / `data-empty` / `isWithEmptyInlineContent` should use
 * {@link isInlineContentEmpty} so inserted spaces count as content.
 */
export function isInlineContentWithoutVisibleText(
  content: readonly InlineNode[],
): boolean {
  for (const node of content) {
    switch (node.__type) {
      case 'text':
      case 'link': {
        if (!isEditableTextWithoutVisibleCharacters(node.text)) {
          return false
        }
        break
      }
      case 'mention':
      case 'line_break': {
        return false
      }
      default: {
        assertNever(node, {
          hint: 'InlineNode/isInlineContentWithoutVisibleText',
        })
      }
    }
  }
  return true
}

/**
 * Whether inline content matches the editor's canonical "empty paragraph" shape:
 * exactly one unmarked {@link TextNode} with `text === ""`.
 *
 * Empty {@link LinkNode} (or other editable-text inline types) are **not** canonical:
 * an empty block must present as plain text so typing and placeholders stay on a
 * `<span>`/text node, not a lingering `<a>`.
 */
export function isCanonicalEmptyInlineContent(
  content: readonly InlineNode[],
): boolean {
  if (content.length !== 1) {
    return false
  }

  const [first] = content
  if (!first || !isTextNode(first)) {
    return false
  }

  return first.text.length === 0 && isMarksEqual(first.marks, createBaseMarks())
}

/**
 * Whether two adjacent inline nodes at a merge/split seam should become one node.
 * Used so `merge_blocks` undoes a mid-node `split_block` back to a single node.
 */
export function canJoinAtMergeSeam(
  left: InlineNode,
  right: InlineNode,
): boolean {
  if (
    !isInlineNodeWithEditableText(left) ||
    !isInlineNodeWithEditableText(right)
  ) {
    return false
  }

  if (left.__type !== right.__type) {
    return false
  }

  if (!isMarksEqual(left.marks, right.marks)) {
    return false
  }

  if (!areDiscussionsEqual(left.discussions, right.discussions)) {
    return false
  }

  if (isLinkNode(left) && isLinkNode(right)) {
    return (
      left.url.href === right.url.href && left.url.title === right.url.title
    )
  }

  return true
}

/**
 * Concatenates `tail` onto `head`, joining the seam into one node when
 * {@link canJoinAtMergeSeam} is true. Preserves the head node's id.
 */
export function joinInlineContentAtMergeSeam(
  head: readonly InlineNode[],
  tail: readonly InlineNode[],
): InlineNode[] {
  const last = head[head.length - 1]
  const [first, ...rest] = tail

  if (
    last &&
    first &&
    canJoinAtMergeSeam(last, first) &&
    isInlineNodeWithEditableText(last) &&
    isInlineNodeWithEditableText(first)
  ) {
    return [
      ...head.slice(0, -1),
      touchInlineNode({ ...last, text: last.text + first.text }),
      ...rest,
    ]
  }

  return [...head, ...tail]
}

/**
 * Merges adjacent text nodes with identical marks into a single node.
 *
 * Preserves the ID of the first node in each merge group so downstream
 * cursors and undo snapshots remain stable.
 *
 * Returns a new array with adjacent compatible text nodes merged.
 */
export function coalesceInlineNodes(
  nodes: readonly InlineNode[],
): InlineNode[] {
  if (nodes.length <= 1) {
    return [...nodes]
  }

  const result: InlineNode[] = []
  let pending: TextNode | null = null

  for (const node of nodes) {
    /** We don't coalesce links and mentions, only text nodes. */
    if (!isTextNode(node)) {
      if (pending) {
        result.push(pending)
        pending = null
      }
      result.push(node)

      continue
    }

    if (
      pending &&
      isMarksEqual(pending.marks, node.marks) &&
      areDiscussionsEqual(pending.discussions, node.discussions)
    ) {
      pending = {
        __type: pending.__type,
        createdAt: pending.createdAt,
        id: pending.id,
        marks: pending.marks,
        metadata: pending.metadata,
        text: pending.text + node.text,
        updatedAt: pending.updatedAt,
        discussions: pending.discussions,
      }
    } else {
      if (pending) {
        result.push(pending)
      }
      pending = node
    }
  }

  if (pending) {
    result.push(pending)
  }

  return result
}
