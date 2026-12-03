import { Dactylo } from '../../src/dactylo'
import type { DactyloOptions } from '../../src/dactylo'

/** Builds a {@link Dactylo} instance for public-API tests. */
export function makeEditor(options: DactyloOptions = {}): Dactylo {
  return new Dactylo(options)
}

/**
 * Editor with markdown and autolink off so typed characters stay literal.
 * Tests that need a shortcut or link conversion should use {@link makeEditor}.
 */
export function makeTypingEditor(options: DactyloOptions = {}): Dactylo {
  return makeEditor(options)
}

function inputEvent(
  inputType: string,
  data?: string,
  dataTransfer: DataTransfer | null = null,
  defaultPrevented = false,
  isComposing = false,
): InputEvent {
  return {
    data: data ?? null,
    dataTransfer,
    defaultPrevented,
    inputType,
    isComposing,
    preventDefault: () => {
      /* InputEvent stub */
    },
    stopPropagation: () => {
      /* InputEvent stub */
    },
  } as InputEvent
}

/** Sends a raw `beforeinput` intent through the composer. */
export function sendInput(
  editor: Dactylo,
  inputType: string,
  data?: string,
  dataTransfer: DataTransfer | null = null,
  defaultPrevented = false,
  isComposing = false,
): boolean {
  return editor.composer.commands.sendInput(
    inputEvent(inputType, data, dataTransfer, defaultPrevented, isComposing),
  )
}

/** One IME session: growing candidates, then compositionend. */
export function composeText(
  editor: Dactylo,
  candidates: readonly string[],
): void {
  editor.composer.commands.setIMEComposing(true)

  for (const candidate of candidates) {
    const handled = sendInput(
      editor,
      'insertCompositionText',
      candidate,
      null,
      false,
      true,
    )
    if (!handled) {
      throw new Error(`insertCompositionText was not handled: ${candidate}`)
    }
  }

  editor.composer.commands.setIMEComposing(false)
}

/** Types `text` as a single `insertText` transaction. */
export function typeText(editor: Dactylo, text: string): void {
  const handled = sendInput(editor, 'insertText', text)
  if (!handled) {
    throw new Error(`insertText was not handled: ${text}`)
  }
}

/** Enter → hard break. */
export function hardBreak(editor: Dactylo): void {
  const handled = sendInput(editor, 'insertParagraph')
  if (!handled) {
    throw new Error('insertParagraph was not handled')
  }
}

/** Shift+Enter → soft break. */
export function softBreak(editor: Dactylo): void {
  const handled = sendInput(editor, 'insertLineBreak')
  if (!handled) {
    throw new Error('insertLineBreak was not handled')
  }
}

/** Backspace / delete content backward. */
export function deleteBackward(editor: Dactylo): void {
  const handled = sendInput(editor, 'deleteContentBackward')
  if (!handled) {
    throw new Error('deleteContentBackward was not handled')
  }
}

/** Delete / delete content forward. */
export function deleteForward(editor: Dactylo): void {
  const handled = sendInput(editor, 'deleteContentForward')
  if (!handled) {
    throw new Error('deleteContentForward was not handled')
  }
}

/** Backspace that may be a no-op (e.g. at the start of the document). */
export function tryDeleteBackward(editor: Dactylo): boolean {
  return sendInput(editor, 'deleteContentBackward')
}

/** Delete that may be a no-op (e.g. at the end of the document). */
export function tryDeleteForward(editor: Dactylo): boolean {
  return sendInput(editor, 'deleteContentForward')
}

/** Pastes plain text. */
export function pastePlainText(editor: Dactylo, text: string): void {
  const dataTransfer = {
    getData: (type: string) => (type === 'text/plain' ? text : ''),
    types: ['text/plain'],
  } as unknown as DataTransfer

  const handled = sendInput(editor, 'insertFromPaste', undefined, dataTransfer)
  if (!handled) {
    throw new Error('insertFromPaste was not handled')
  }
}

/** Platform-shortcut keydown using physical `event.code`. */
export function pressShortcut(
  editor: Dactylo,
  code: string,
  mods: {
    ctrl?: boolean
    meta?: boolean
    shift?: boolean
    defaultPrevented?: boolean
  } = {},
): boolean {
  return editor.composer.commands.sendKeydown({
    altKey: false,
    code,
    ctrlKey: mods.ctrl ?? false,
    defaultPrevented: mods.defaultPrevented ?? false,
    key: code === 'Escape' ? 'Escape' : code,
    metaKey: mods.meta ?? false,
    preventDefault: () => {
      /* KeyboardEvent stub */
    },
    shiftKey: mods.shift ?? false,
    stopPropagation: () => {
      /* KeyboardEvent stub */
    },
  } as KeyboardEvent)
}
