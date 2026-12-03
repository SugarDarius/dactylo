import { describe, expect, test } from 'vitest'

import {
  blockTexts,
  composeText,
  focus,
  makePipeline,
  requireCursor,
  selectOffsetsInCurrentNode,
  sendInput,
  snapshot,
  typeText,
} from '../utils/pipeline'

describe('TransactionPipeline IME composition', () => {
  test('does not mutate the document during composition', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const before = snapshot(pipeline.context)

    pipeline.setIMEComposing(true)
    sendInput(pipeline, 'insertCompositionText', 'n', true)
    sendInput(pipeline, 'insertCompositionText', 'に', true)

    expect(snapshot(pipeline.context)).toEqual(before)
    expect(pipeline.canUndo()).toBe(false)
    expect(pipeline.isIMEComposing).toBe(true)
  })

  test('commits the last candidate as one history entry', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const before = snapshot(pipeline.context)

    composeText(pipeline, ['n', 'に', '日本', '日本語'])

    expect(blockTexts(pipeline.context)).toEqual(['日本語'])
    expect(requireCursor(pipeline.context).offset).toBe(3)
    expect(pipeline.isIMEComposing).toBe(false)

    pipeline.undo()
    expect(snapshot(pipeline.context)).toEqual(before)
    expect(pipeline.canUndo()).toBe(false)
  })

  test('cancelled composition inserts nothing', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const before = snapshot(pipeline.context)

    pipeline.setIMEComposing(true)
    sendInput(pipeline, 'insertCompositionText', 'n', true)
    sendInput(pipeline, 'insertCompositionText', '', true)
    pipeline.setIMEComposing(false)

    expect(snapshot(pipeline.context)).toEqual(before)
    expect(pipeline.canUndo()).toBe(false)
  })

  test('insertFromComposition commits the pending string once', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    pipeline.setIMEComposing(true)
    sendInput(pipeline, 'insertCompositionText', '日本語', true)
    expect(sendInput(pipeline, 'insertFromComposition', '日本語')).toBe(true)

    expect(blockTexts(pipeline.context)).toEqual(['日本語'])

    pipeline.setIMEComposing(false)
    expect(blockTexts(pipeline.context)).toEqual(['日本語'])
  })

  test('does not double-commit compositionend and a trailing confirm', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    pipeline.setIMEComposing(true)
    sendInput(pipeline, 'insertCompositionText', '日本語', true)
    pipeline.setIMEComposing(false)

    expect(sendInput(pipeline, 'insertCompositionText', '日本語', false)).toBe(
      true,
    )
    expect(blockTexts(pipeline.context)).toEqual(['日本語'])
  })

  test('swallows Safari insertText duplicate after compositionend', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    composeText(pipeline, ['日本語'])
    expect(sendInput(pipeline, 'insertText', '日本語')).toBe(true)

    expect(blockTexts(pipeline.context)).toEqual(['日本語'])
  })

  test('ignores insertText and backspace while composing', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const before = snapshot(pipeline.context)

    pipeline.setIMEComposing(true)
    sendInput(pipeline, 'insertCompositionText', 'に', true)

    expect(sendInput(pipeline, 'insertText', 'x')).toBe(false)
    expect(sendInput(pipeline, 'deleteContentBackward')).toBe(false)
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('replaces a range selection with the composed text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello')
    selectOffsetsInCurrentNode(pipeline, 0, 5)

    composeText(pipeline, ['日本語'])

    expect(blockTexts(pipeline.context)).toEqual(['日本語'])
  })

  test('1-char composition does not coalesce into the previous typing burst', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'A')

    composeText(pipeline, ['あ'])

    expect(blockTexts(pipeline.context)).toEqual(['Aあ'])

    pipeline.undo()
    expect(blockTexts(pipeline.context)).toEqual(['A'])

    pipeline.undo()
    expect(blockTexts(pipeline.context)).toEqual([''])
  })
})
