import { isMentionNode } from './inline-nodes'
import type { InlineNode } from './inline-nodes'

/** Callback to resolve the text of mentions by entity id. */
export type ResolveMentionsTextCallback = (
  entityIds: readonly string[],
) => Readonly<Record<string, string>>

/**
 * Resolves the text for mentions in a set of {@link InlineNode} by entity id.
 *
 * All entity ids are collected into one single set
 * and passed to the callback `resolveMentionsText` in one single batch call.
 *
 * Returns a record of id to text.
 *
 * @example
 * ```ts
 * const mentionsTexts = mentionsTextResolver(nodes, (entityIds) => {
 *   return entityIds.map((id) => [id, names[id] ?? ''])
 * })
 *
 * console.log(mentionsTexts) // 👉🏻 { '1': 'John Doe', '2': 'Jane Doe' }
 * ```
 */
export function mentionsTextResolver(
  nodes: InlineNode[],
  resolveMentionsText?: ResolveMentionsTextCallback,
): Record<string, string> {
  if (!resolveMentionsText) {
    return {}
  }

  const mentionEntityIds = new Set<string>()

  for (const node of nodes) {
    if (isMentionNode(node)) {
      mentionEntityIds.add(node.entity.id)
    }
  }

  if (mentionEntityIds.size <= 0) {
    return {}
  }

  return resolveMentionsText([...mentionEntityIds])
}
