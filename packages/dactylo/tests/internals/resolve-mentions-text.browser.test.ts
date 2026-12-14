import { describe, expect, test, vi } from 'vitest'

import {
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
} from '../../src/internals/inline-nodes'
import { mentionsTextResolver } from '../../src/internals/resolve-mentions-text'

function mention(id: string) {
  return createMentionNode({
    entity: { data: { name: id }, id },
  })
}

describe('mentionsTextResolver', () => {
  test('returns empty when resolveMentionsText is omitted', () => {
    expect(mentionsTextResolver([mention('user-jane')])).toEqual({})
  })

  test('returns empty and does not call resolveMentionsText when there are no mention nodes', () => {
    const resolveMentionsText = vi.fn(() => ({ 'user-jane': 'Jane' }))

    expect(mentionsTextResolver([], resolveMentionsText)).toEqual({})
    expect(
      mentionsTextResolver(
        [
          createTextNode({ text: 'hello' }),
          createLineBreakNode(),
          createLinkNode({
            text: 'link',
            url: { href: 'https://example.com', title: '' },
          }),
        ],
        resolveMentionsText,
      ),
    ).toEqual({})
    expect(resolveMentionsText).not.toHaveBeenCalled()
  })

  test('calls resolveMentionsText once with distinct entity ids in first-seen order', () => {
    const resolveMentionsText = vi.fn((entityIds: readonly string[]) =>
      Object.fromEntries(entityIds.map((id) => [id, id.toUpperCase()])),
    )

    expect(
      mentionsTextResolver(
        [
          createTextNode({ text: 'hi' }),
          mention('user-jane'),
          mention('user-jane'),
          mention('user-bob'),
        ],
        resolveMentionsText,
      ),
    ).toEqual({ 'user-jane': 'USER-JANE', 'user-bob': 'USER-BOB' })
    expect(resolveMentionsText).toHaveBeenCalledTimes(1)
    expect(resolveMentionsText).toHaveBeenCalledWith(['user-jane', 'user-bob'])
  })
})
