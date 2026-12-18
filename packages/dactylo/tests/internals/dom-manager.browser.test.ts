// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest'

import type { BlockId } from '../../src/internals/blocks'
import {
  DOMManager,
  isFocusInsideEditor,
  isPortaledPopupTarget,
  isTypingTarget,
  shouldReclaimCaretOnFocusEvent,
} from '../../src/internals/dom-manager'
import type { NodeId } from '../../src/internals/inline-nodes'
import { createCursor, createRange } from '../../src/internals/selection'
import type { Selection } from '../../src/internals/selection'

const BLOCK_ID = 'bl_0001' as BlockId
const NODE_ID = 'nd_0001' as NodeId

function nextFrame(): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- rAF has no Promise API
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

function nextMicrotask(): Promise<void> {
  return Promise.resolve()
}

function mountEditable(): HTMLDivElement {
  const editable = document.createElement('div')
  editable.setAttribute('dactylo-editable', '')
  editable.innerHTML = `
    <div dactylo-blocks>
      <div dactylo-block data-dactylo-block-id="${BLOCK_ID}">
        <div dactylo-block-content data-dactylo-block-content-editable="true">
          <span dactylo-node data-dactylo-node-id="${NODE_ID}" dactylo-text-node>Hello</span>
        </div>
      </div>
    </div>
  `
  document.body.append(editable)
  return editable
}

function textNode(editable: HTMLDivElement): Text {
  const span = editable.querySelector('[dactylo-text-node]')
  const text = span?.firstChild
  if (!(text instanceof Text)) {
    throw new TypeError('Expected a text node in the fixture')
  }
  return text
}

function setDomCaret(editable: HTMLDivElement, offset: number): void {
  const point = textNode(editable)
  const range = document.createRange()
  range.setStart(point, offset)
  range.collapse(true)

  const blockContent = editable.querySelector(
    '[dactylo-block-content]',
  ) as HTMLElement
  blockContent.focus()

  const domSelection = window.getSelection()
  if (!domSelection) {
    throw new Error('Expected window.getSelection()')
  }
  domSelection.removeAllRanges()
  domSelection.addRange(range)
}

function setDomRange(
  editable: HTMLDivElement,
  start: number,
  end: number,
): void {
  const point = textNode(editable)
  const range = document.createRange()
  range.setStart(point, start)
  range.setEnd(point, end)

  const blockContent = editable.querySelector(
    '[dactylo-block-content]',
  ) as HTMLElement
  blockContent.focus()

  const domSelection = window.getSelection()
  if (!domSelection) {
    throw new Error('Expected window.getSelection()')
  }
  domSelection.removeAllRanges()
  domSelection.addRange(range)
}

function modelRange() {
  return createRange(
    { blockId: BLOCK_ID, nodeId: NODE_ID, offset: 1 },
    { blockId: BLOCK_ID, nodeId: NODE_ID, offset: 4 },
  )
}

function caretOffset(): number | null {
  const domSelection = window.getSelection()
  if (!domSelection || !domSelection.isCollapsed) {
    return null
  }
  return domSelection.anchorOffset
}

describe('DOMManager', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  test('paintCaretAt writes the caret on a microtask, before the next frame', async () => {
    const editable = mountEditable()
    const cursor = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => cursor,
    })
    manager.attach(editable)

    setDomCaret(editable, 0)
    manager.paintCaretAt()

    expect(caretOffset()).toBe(0)

    await nextMicrotask()

    expect(caretOffset()).toBe(5)
  })

  test('paintCaretAt reclaims the caret when a toolbar button holds focus', async () => {
    const editable = mountEditable()
    const cursor = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => cursor,
    })
    manager.attach(editable)

    const button = document.createElement('button')
    document.body.append(button)
    button.focus()

    manager.paintCaretAt()
    await nextMicrotask()

    expect(caretOffset()).toBe(5)
    expect(editable.contains(document.activeElement)).toBe(true)
  })

  test('paintCaretAt reclaims the caret when the outer editable holds focus', async () => {
    const editable = mountEditable()
    const cursor = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => cursor,
    })
    manager.attach(editable)

    editable.tabIndex = 0
    editable.focus()

    const blocks = editable.querySelector('[dactylo-blocks]')
    if (!blocks) {
      throw new Error('Expected [dactylo-blocks]')
    }

    const leaked = document.createRange()
    leaked.setStart(blocks, 0)
    leaked.collapse(true)
    const domSelection = window.getSelection()
    if (!domSelection) {
      throw new Error('Expected window.getSelection()')
    }
    domSelection.removeAllRanges()
    domSelection.addRange(leaked)

    manager.paintCaretAt()
    await nextMicrotask()

    const blockContent = editable.querySelector('[dactylo-block-content]')
    expect(document.activeElement).toBe(blockContent)
    expect(caretOffset()).toBe(5)
  })

  test('paintCaretAt does not steal focus from an outside typing field', async () => {
    const editable = mountEditable()
    const cursor = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => cursor,
    })
    manager.attach(editable)

    const textarea = document.createElement('textarea')
    document.body.append(textarea)
    textarea.focus()

    manager.paintCaretAt()
    await nextMicrotask()

    expect(document.activeElement).toBe(textarea)
  })

  test('paintCaretAt cancel drops a stale paint before it flushes', async () => {
    const editable = mountEditable()
    const cursor = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => cursor,
    })
    manager.attach(editable)

    setDomCaret(editable, 0)
    const cancel = manager.paintCaretAt()
    cancel()

    await nextMicrotask()

    expect(caretOffset()).toBe(0)
  })

  test('scheduleSync commits the DOM caret on the next animation frame', async () => {
    const editable = mountEditable()
    let selection: Selection | null = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })
    const committed: Selection[] = []

    const manager = new DOMManager({
      commitSelection: (next) => {
        if (next) {
          committed.push(next)
          selection = next
        }
      },
      getIMEComposingState: () => false,
      getSelection: () => selection,
    })
    manager.attach(editable)

    setDomCaret(editable, 2)
    manager.scheduleSync()

    expect(committed).toEqual([])

    await nextFrame()

    expect(committed).toEqual([
      createCursor({ blockId: BLOCK_ID, nodeId: NODE_ID, offset: 2 }),
    ])
  })

  test('paintCaretAt drops a pending DOM sync', async () => {
    const editable = mountEditable()
    const cursor = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })
    const committed: Selection[] = []

    const manager = new DOMManager({
      commitSelection: (next) => {
        if (next) {
          committed.push(next)
        }
      },
      getIMEComposingState: () => false,
      getSelection: () => cursor,
    })
    manager.attach(editable)

    setDomCaret(editable, 1)
    manager.scheduleSync()
    manager.paintCaretAt()

    expect(caretOffset()).toBe(1)

    await nextMicrotask()

    expect(caretOffset()).toBe(5)

    await nextFrame()

    expect(committed).toEqual([])
  })

  test('paintRangeAt writes the range on a microtask, before the next frame', async () => {
    const editable = mountEditable()
    const range = createRange(
      { blockId: BLOCK_ID, nodeId: NODE_ID, offset: 1 },
      { blockId: BLOCK_ID, nodeId: NODE_ID, offset: 4 },
    )

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => range,
    })
    manager.attach(editable)

    setDomCaret(editable, 0)
    manager.paintRangeAt()

    expect(window.getSelection()?.isCollapsed).toBe(true)

    await nextMicrotask()

    const domSelection = window.getSelection()
    expect(domSelection?.isCollapsed).toBe(false)
    expect(domSelection?.anchorOffset).toBe(1)
    expect(domSelection?.focusOffset).toBe(4)
  })

  test('paintRangeAt does not steal focus from an element outside the editor', async () => {
    const editable = mountEditable()
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    expect(document.activeElement).toBe(input)

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => modelRange(),
    })
    manager.attach(editable)
    manager.paintRangeAt()

    await nextMicrotask()

    expect(document.activeElement).toBe(input)
  })

  test('paintCaretAt does not steal focus from an element outside the editor', async () => {
    const editable = mountEditable()
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    expect(document.activeElement).toBe(input)

    const cursor = createCursor({
      blockId: BLOCK_ID,
      nodeId: NODE_ID,
      offset: 5,
    })
    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('paint must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => cursor,
    })
    manager.attach(editable)
    manager.paintCaretAt()

    await nextMicrotask()

    expect(document.activeElement).toBe(input)
  })

  test('getActiveRange returns a clone matching the DOM range', () => {
    const editable = mountEditable()
    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('getActiveRange must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => modelRange(),
    })
    manager.attach(editable)
    setDomRange(editable, 1, 4)

    const range = manager.getActiveRange()
    const live = window.getSelection()?.getRangeAt(0)

    expect(range).not.toBeNull()
    expect(range).not.toBe(live)
    expect(range?.startOffset).toBe(1)
    expect(range?.endOffset).toBe(4)
  })

  test('getActiveRange clone is detached from later window selection changes', () => {
    const editable = mountEditable()
    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('getActiveRange must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => modelRange(),
    })
    manager.attach(editable)
    setDomRange(editable, 1, 4)

    const range = manager.getActiveRange()
    setDomCaret(editable, 0)

    expect(range?.startOffset).toBe(1)
    expect(range?.endOffset).toBe(4)
  })

  test('getActiveRange returns null for a cursor model selection', () => {
    const editable = mountEditable()
    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('getActiveRange must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () =>
        createCursor({ blockId: BLOCK_ID, nodeId: NODE_ID, offset: 2 }),
    })
    manager.attach(editable)
    setDomRange(editable, 1, 4)

    expect(manager.getActiveRange()).toBeNull()
  })

  test('getActiveRange returns null when the window selection is outside the editable', () => {
    const editable = mountEditable()
    const outside = document.createElement('div')
    outside.contentEditable = 'true'
    outside.textContent = 'Other'
    document.body.append(outside)

    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('getActiveRange must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => modelRange(),
    })
    manager.attach(editable)

    const outsideText = outside.firstChild
    if (!(outsideText instanceof Text)) {
      throw new TypeError('Expected a text node outside the editable')
    }
    const outsideRange = document.createRange()
    outsideRange.setStart(outsideText, 0)
    outsideRange.setEnd(outsideText, 5)
    const domSelection = window.getSelection()
    if (!domSelection) {
      throw new Error('Expected window.getSelection()')
    }
    domSelection.removeAllRanges()
    domSelection.addRange(outsideRange)

    expect(manager.getActiveRange()).toBeNull()
  })

  test('getActiveRange returns null while IME is composing', () => {
    const editable = mountEditable()
    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('getActiveRange must not commit a selection')
      },
      getIMEComposingState: () => true,
      getSelection: () => modelRange(),
    })
    manager.attach(editable)
    setDomRange(editable, 1, 4)

    expect(manager.getActiveRange()).toBeNull()
  })

  test('getActiveRange returns null when the editable is not attached', () => {
    const editable = mountEditable()
    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('getActiveRange must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => modelRange(),
    })
    setDomRange(editable, 1, 4)

    expect(manager.getActiveRange()).toBeNull()
  })

  test('getActiveRange returns null when the DOM range is still collapsed', () => {
    const editable = mountEditable()
    const manager = new DOMManager({
      commitSelection: () => {
        throw new Error('getActiveRange must not commit a selection')
      },
      getIMEComposingState: () => false,
      getSelection: () => modelRange(),
    })
    manager.attach(editable)
    setDomCaret(editable, 2)

    expect(manager.getActiveRange()).toBeNull()
  })
})

describe('isTypingTarget', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  test('returns false for null and non-node targets', () => {
    expect(isTypingTarget(null)).toBe(false)
    expect(isTypingTarget(window)).toBe(false)
  })

  test('returns false for toolbar buttons and icons inside them', () => {
    const button = document.createElement('button')
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    button.append(icon)
    document.body.append(button)

    expect(isTypingTarget(button)).toBe(false)
    expect(isTypingTarget(icon)).toBe(false)
  })

  test('returns false for button and submit inputs', () => {
    const button = document.createElement('input')
    button.type = 'button'
    const submit = document.createElement('input')
    submit.type = 'submit'

    expect(isTypingTarget(button)).toBe(false)
    expect(isTypingTarget(submit)).toBe(false)
  })

  test('returns true for text fields, selects, and nested contenteditables', () => {
    const textarea = document.createElement('textarea')
    const select = document.createElement('select')
    const text = document.createElement('input')
    text.type = 'text'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    const editable = document.createElement('div')
    editable.contentEditable = 'true'

    expect(isTypingTarget(textarea)).toBe(true)
    expect(isTypingTarget(select)).toBe(true)
    expect(isTypingTarget(text)).toBe(true)
    expect(isTypingTarget(checkbox)).toBe(true)
    expect(isTypingTarget(editable)).toBe(true)
  })
})

describe('isPortaledPopupTarget', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  test('returns false for null and ordinary toolbar controls', () => {
    const button = document.createElement('button')
    document.body.append(button)

    expect(isPortaledPopupTarget(null)).toBe(false)
    expect(isPortaledPopupTarget(button)).toBe(false)
  })

  test('returns true for menu items and nested icons', () => {
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const item = document.createElement('div')
    item.setAttribute('role', 'menuitem')
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    item.append(icon)
    menu.append(item)
    document.body.append(menu)

    expect(isPortaledPopupTarget(menu)).toBe(true)
    expect(isPortaledPopupTarget(item)).toBe(true)
    expect(isPortaledPopupTarget(icon)).toBe(true)
  })

  test('returns true for listbox and dialog popups', () => {
    const listbox = document.createElement('div')
    listbox.setAttribute('role', 'listbox')
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(listbox, dialog)

    expect(isPortaledPopupTarget(listbox)).toBe(true)
    expect(isPortaledPopupTarget(dialog)).toBe(true)
  })
})

describe('shouldReclaimCaretOnFocusEvent', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  test('returns true when focus lands on body or a leftover guard', () => {
    expect(shouldReclaimCaretOnFocusEvent(document.body, null)).toBe(true)

    const button = document.createElement('button')
    document.body.append(button)

    expect(shouldReclaimCaretOnFocusEvent(document.body, button)).toBe(true)
  })

  test('returns false when focus is moving to a typing field', () => {
    const input = document.createElement('input')
    input.type = 'url'
    document.body.append(input)

    expect(shouldReclaimCaretOnFocusEvent(document.body, input)).toBe(false)
    expect(shouldReclaimCaretOnFocusEvent(input, null)).toBe(false)
  })

  test('returns false when focus is moving to a field inside a portaled dialog', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const href = document.createElement('input')
    href.type = 'url'
    const text = document.createElement('input')
    dialog.append(href, text)
    document.body.append(dialog)

    expect(shouldReclaimCaretOnFocusEvent(document.body, href)).toBe(false)
    expect(shouldReclaimCaretOnFocusEvent(href, text)).toBe(false)
    expect(shouldReclaimCaretOnFocusEvent(document.body, dialog)).toBe(false)
  })
})

describe('isFocusInsideEditor', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  test('returns true when nothing or the editor holds focus', () => {
    const surface = document.createElement('div')
    surface.setAttribute('dactylo-editable', '')
    surface.contentEditable = 'true'
    document.body.append(surface)

    expect(isFocusInsideEditor(surface)).toBe(true)

    surface.focus()
    expect(isFocusInsideEditor(surface)).toBe(true)
  })

  test('returns false when an outside typing field holds focus', () => {
    const surface = document.createElement('div')
    surface.setAttribute('dactylo-editable', '')
    const textarea = document.createElement('textarea')
    document.body.append(surface, textarea)
    textarea.focus()

    expect(isFocusInsideEditor(surface)).toBe(false)
  })

  test('returns true when a toolbar button or portaled menu holds focus', () => {
    const surface = document.createElement('div')
    surface.setAttribute('dactylo-editable', '')
    const button = document.createElement('button')
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    menu.tabIndex = 0
    document.body.append(surface, button, menu)

    button.focus()
    expect(isFocusInsideEditor(surface)).toBe(true)

    menu.focus()
    expect(isFocusInsideEditor(surface)).toBe(true)
  })
})
