'use client'

import type {
  BlockId,
  DocumentJsonInput,
  MarkKey,
  RangeSelection,
  Selection,
} from '@sugardarius/dactylo'
import type {
  ComposerBulletListItemBlockMarkerDotProps,
  ComposerBulletListItemBlockProps,
  ComposerCheckboxListItemBlockProps,
  ComposerCheckboxListItemCheckboxProps,
  ComposerDividerBlockProps,
  ComposerDividerBlockSeparatorProps,
  ComposerHeadingBlockProps,
  ComposerLinkNodeProps,
  ComposerMentionNodeProps,
  ComposerNumberedListItemBlockMarkerNumberingProps,
  ComposerNumberedListItemBlockProps,
  ComposerParagraphBlockProps,
  ComposerQuoteBlockMarkerBorderProps,
  ComposerQuoteBlockProps,
  ComposerTextNodeProps,
} from '@sugardarius/dactylo/react'
import {
  Composer,
  useBlocks,
  useBlockTypeLabelFromSelection,
  useBulletLists,
  useCanEdit,
  useCheckboxLists,
  useCommandTrigger,
  useCursorSelection,
  useDividers,
  useDocument,
  useDomActiveRange,
  useEditableListener,
  useEditorConfig,
  useEmojisTrigger,
  useHeadings,
  useHistory,
  useInlineDiscussions,
  useInlineNodes,
  useIsDocumentEmpty,
  useIsFocused,
  useMark,
  useMarks,
  useMention,
  useMentionDidCreatedListener,
  useNumberedLists,
  useOnRedoCallback,
  useOnUndoCallback,
  useParagraphs,
  useQuotes,
  useRangeSelection,
  useSelection,
  useSetEditable,
  useUnresolvedDiscussions,
} from '@sugardarius/dactylo/react'
import type {
  EmojiPickerListCategoryHeaderProps,
  EmojiPickerListEmojiProps,
  EmojiPickerListRowProps,
} from 'frimousse'
import { EmojiPicker } from 'frimousse'
import {
  BadgeCheck,
  Baseline,
  Bold,
  Check,
  ChevronDown,
  Code,
  CodeXml,
  Eraser,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Italic,
  Link,
  List,
  ListOrdered,
  Lock,
  LockOpen,
  MessageSquarePlus,
  Minus,
  PencilOff,
  Pilcrow,
  Plus,
  Quote,
  Redo2,
  Replace,
  Smile,
  SquareCheck,
  Strikethrough,
  Subscript,
  Superscript,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  Trash2,
  Underline,
  Undo2,
  UserRoundPlus,
} from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'

import { Avatar, AvatarBadge, AvatarFallback } from '~/components/ui/avatar'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { ButtonGroup } from '~/components/ui/button-group'
import { Checkbox } from '~/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '~/components/ui/hover-card'
import { Input } from '~/components/ui/input'
import { Kbd } from '~/components/ui/kbd'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '~/components/ui/popover'
import { Separator } from '~/components/ui/separator'
import { ThemeSwitcher } from '~/components/ui/theme-switcher'
import { toast } from '~/components/ui/toast'
import { Toggle } from '~/components/ui/toggle'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '~/components/ui/tooltip'
import { cn } from '~/lib/utils'

import { MarkdownExportButton } from './markdown-export-dialog'

const USERS = [
  {
    fullName: 'Aurélien',
    id: 'aurelien@liveblocks.io',
    role: 'Product Engineer',
  },
  {
    fullName: 'Nimesh',
    id: 'nimesh@liveblocks.io',
    role: 'Product Engineer',
  },
  {
    fullName: 'Pierre',
    id: 'pierre@liveblocks.io',
    role: 'Design Engineer',
  },
  {
    fullName: 'Vincent',
    id: 'vincent@liveblocks.io',
    role: 'Product Engineer',
  },
  {
    fullName: 'Marc',
    id: 'marc@liveblocks.io',
    role: 'Design Engineer',
  },
  {
    fullName: 'Chris',
    id: 'chris@liveblocks.io',
    role: 'Developer Relations',
  },
  {
    fullName: 'Olivier',
    id: 'olivier@liveblocks.io',
    role: 'Product Engineer',
  },
  {
    fullName: 'Adrien',
    id: 'adrien@liveblocks.io',
    role: 'Head of Product',
  },
  {
    fullName: 'Florent',
    id: 'florent@liveblocks.io',
    role: 'Product Engineer',
  },
  {
    fullName: 'Alicia',
    id: 'alicia@liveblocks.io',
    role: 'Head of People',
  },
  {
    fullName: 'Stacy',
    id: 'stacy@liveblocks.io',
    role: 'Head of Sales',
  },
  {
    fullName: 'Steven',
    id: 'steven@liveblocks.io',
    role: 'CEO',
  },
  {
    fullName: 'Nico',
    id: 'nico@sfeir.com',
    role: 'Developer Advocate',
  },
] as const

const THREADS = [
  {
    id: 'thread-1',
    authorId: 'aurelien@liveblocks.io',
    resolved: false,
    comments: [
      {
        id: 'comment-1',
        authorId: 'aurelien@liveblocks.io',
        body: 'This intro is a good place to try discussions.',
      },
      {
        id: 'comment-2',
        authorId: 'nimesh@liveblocks.io',
        body: "It's up to developers to bring threads or simple comments!",
      },
      {
        id: 'comment-3',
        authorId: 'nico@sfeir.com',
        body: "Let's go 🚀",
      },
    ],
  },
]

function useAddThread() {
  const { addDiscussion } = useInlineNodes()

  const addThread = useCallback(() => {
    const id = `thread-${THREADS.length + 1}`
    const author = USERS[Math.floor(Math.random() * USERS.length)]
    if (!author) {
      return
    }

    THREADS.push({
      id,
      authorId: author.id,
      resolved: false,
      comments: [
        {
          id: 'comment-1',
          authorId: author.id,
          body: '',
        },
      ],
    })

    addDiscussion({
      discussion: {
        id,
        data: {
          pending: true,
          authorId: author.id,
        },
      },
    })
  }, [addDiscussion])

  return addThread
}

function usePatchThread() {
  const { patch } = useInlineDiscussions()

  const patchThread = useCallback(
    (threadId: string, opts: { resolved?: boolean; body: string }) => {
      const thread = THREADS.find((t) => t.id === threadId)
      if (!thread) {
        return
      }

      const [comment] = thread.comments

      thread.comments[0] = {
        ...comment,
        body: opts.body,
      }

      patch({
        data: {
          authorId: thread.authorId,
          pending: false,
        },
        id: threadId,
        resolved: opts.resolved,
      })
    },
    [patch],
  )

  return patchThread
}

function useResolveThread() {
  const { patch } = useInlineDiscussions()

  const resolveThread = useCallback(
    (threadId: string) => {
      const thread = THREADS.find((t) => t.id === threadId)
      if (!thread) {
        return
      }

      thread.resolved = true
      patch({
        id: threadId,
        resolved: true,
      })
    },
    [patch],
  )

  return resolveThread
}

function useRemoveThread() {
  const { remove } = useInlineDiscussions()

  const removeThread = useCallback(
    (threadId: string) => {
      THREADS.filter((t) => t.id !== threadId)
      remove({ id: threadId })
    },
    [remove],
  )

  return removeThread
}

function getInitials(fullName: string): string {
  const [first, ...rest] = fullName.split(' ').filter(Boolean)
  if (!first) {
    return '?'
  }
  const last = rest.at(-1)
  if (!last) {
    return first.slice(0, 2).toUpperCase()
  }
  return `${first[0]}${last[0]}`.toUpperCase()
}

export function EditableListener() {
  useEditableListener(({ editable }) => {
    toast.add({
      title: `Editor is now ${editable ? 'editable' : 'read-only'}.`,
      type: 'info',
    })
  })

  return null
}

export function OnUndoCallback() {
  useOnUndoCallback(() => {
    toast.add({
      title: 'Undo was applied.',
      type: 'info',
    })
  })
  return null
}

export function OnRedoCallback() {
  useOnRedoCallback(() => {
    toast.add({
      title: 'Redo was applied.',
      type: 'info',
    })
  })
  return null
}
export function MentionDidCreatedListener() {
  useMentionDidCreatedListener(({ entity }) => {
    toast.add({
      title: `Mention created: ${entity.data.fullName}.`,
      type: 'info',
    })
  })

  return null
}

export function MarkToggleButton({
  mark,
  tooltipContent,
  children,
}: React.PropsWithChildren<{
  mark: MarkKey
  tooltipContent: React.ReactNode
}>) {
  const canEdit = useCanEdit()
  const { active, toggle } = useMark(mark)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            pressed={active}
            variant='outline'
            size='sm'
            onPressedChange={() => toggle()}
            disabled={!canEdit}
            className='border-0'
          >
            {children}
          </Toggle>
        }
      />
      <TooltipContent>{tooltipContent}</TooltipContent>
    </Tooltip>
  )
}

export function ActionButton({
  disabled,
  onClick,
  onMouseDown,
  tooltipContent,
  children,
}: React.PropsWithChildren<{
  disabled: boolean
  tooltipContent: React.ReactNode
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  onMouseDown?: (e: React.MouseEvent<HTMLButtonElement>) => void
}>) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant='ghost'
            size='icon'
            disabled={disabled}
            onClick={onClick}
            onMouseDown={onMouseDown}
          >
            {children}
          </Button>
        }
      />
      <TooltipContent>{tooltipContent}</TooltipContent>
    </Tooltip>
  )
}

function EmojiPickerCategoryHeader({
  category,
  ...props
}: EmojiPickerListCategoryHeaderProps) {
  return (
    <div
      {...props}
      className='bg-popover text-muted-foreground px-3 pt-3 pb-1.5 text-xs font-medium'
    >
      {category.label}
    </div>
  )
}

function EmojiPickerRow({ children, ...props }: EmojiPickerListRowProps) {
  return (
    <div className='scroll-my-1.5 px-1.5' {...props}>
      {children}
    </div>
  )
}

function EmojiPickerEmoji({ emoji, ...props }: EmojiPickerListEmojiProps) {
  return (
    <button
      type='button'
      {...props}
      className='data-active:bg-muted flex size-8 items-center justify-center rounded-md text-lg'
    >
      {emoji.emoji}
    </button>
  )
}

function EditorEmojiPicker({
  onEmojiSelect,
  search,
  noSearch = false,
}: {
  onEmojiSelect: (emoji: string) => void
  search?: string
  noSearch?: boolean
}) {
  return (
    <EmojiPicker.Root
      className='isolate flex h-92 w-fit flex-col bg-transparent'
      onEmojiSelect={({ emoji }) => {
        onEmojiSelect(emoji)
      }}
    >
      <EmojiPicker.Search
        className={cn(
          'bg-muted z-10 mx-2 mt-2 appearance-none rounded-md px-2.5 py-2 text-sm outline-hidden',
          {
            hidden: noSearch,
          },
        )}
        {...(search === undefined
          ? {}
          : { readOnly: true, tabIndex: -1, value: search })}
      />
      <EmojiPicker.Viewport className='relative flex-1 outline-hidden'>
        <EmojiPicker.Loading className='text-muted-foreground absolute inset-0 flex items-center justify-center text-sm'>
          Loading…
        </EmojiPicker.Loading>
        <EmojiPicker.Empty className='text-muted-foreground absolute inset-0 flex items-center justify-center text-sm'>
          No emoji found.
        </EmojiPicker.Empty>
        <EmojiPicker.List
          className='pb-1.5 select-none'
          components={{
            CategoryHeader: EmojiPickerCategoryHeader,
            Emoji: EmojiPickerEmoji,
            Row: EmojiPickerRow,
          }}
        />
      </EmojiPicker.Viewport>
    </EmojiPicker.Root>
  )
}

export function EmojiPickerButton() {
  const canEdit = useCanEdit()
  const selection = useSelection()
  const { insertText } = useInlineNodes()
  const [open, setOpen] = useState(false)
  const [selectionAt, setSelectionAt] = useState<Selection | null>(null)

  return (
    <Popover
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setSelectionAt(selection)
        }
        setOpen(nextOpen)
      }}
      open={open}
    >
      <Tooltip>
        <PopoverTrigger
          disabled={!canEdit}
          render={
            <TooltipTrigger
              render={
                <Button
                  disabled={!canEdit}
                  onMouseDown={(event) => {
                    event.preventDefault()
                  }}
                  size='icon'
                  variant='ghost'
                >
                  <Smile className='size-3.5' />
                </Button>
              }
            />
          }
        />
        <TooltipContent>Insert emoji</TooltipContent>
      </Tooltip>
      <PopoverContent align='start' className='w-fit overflow-hidden p-0'>
        <EditorEmojiPicker
          onEmojiSelect={(emoji) => {
            insertText({ at: selectionAt, text: emoji })
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

const FONT_COLORS = [
  { label: 'Red', swatch: 'bg-red-600', value: 'red' },
  { label: 'Orange', swatch: 'bg-orange-500', value: 'orange' },
  { label: 'Green', swatch: 'bg-green-600', value: 'green' },
  { label: 'Blue', swatch: 'bg-blue-600', value: 'blue' },
  { label: 'Purple', swatch: 'bg-violet-600', value: 'purple' },
  { label: 'Pink', swatch: 'bg-pink-500', value: 'pink' },
] as const

const FONT_COLOR_CLASS_NAME = {
  blue: 'text-blue-600',
  green: 'text-green-600',
  orange: 'text-orange-500',
  pink: 'text-pink-500',
  purple: 'text-violet-600',
  red: 'text-red-600',
} as const satisfies Record<(typeof FONT_COLORS)[number]['value'], string>

export function FontColorMenu() {
  const canEdit = useCanEdit()

  const cursor = useCursorSelection()
  const range = useRangeSelection()

  const { isolateText, read } = useInlineNodes()

  const [open, setOpen] = useState(false)
  const [rangeAt, setRangeAt] = useState<RangeSelection | null>(null)

  const pointer =
    cursor?.anchor ??
    (range && range.anchor.nodeId === range.focus.nodeId ? range.anchor : null)
  const selectedNode = pointer
    ? read({ blockId: pointer.blockId, nodeId: pointer.nodeId })
    : null
  const color =
    selectedNode?.__type === 'text'
      ? (selectedNode.metadata.fontColor ?? null)
      : null

  return (
    <DropdownMenu
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setRangeAt(range)
        }
        setOpen(nextOpen)
      }}
      open={open}
    >
      <Tooltip>
        <DropdownMenuTrigger
          disabled={!canEdit}
          render={
            <TooltipTrigger
              render={
                <Button
                  disabled={!canEdit}
                  onMouseDown={(event) => {
                    event.preventDefault()
                  }}
                  size='icon'
                  variant='ghost'
                >
                  <Baseline
                    className={cn(
                      'size-3.5',
                      color ? FONT_COLOR_CLASS_NAME[color] : undefined,
                    )}
                  />
                </Button>
              }
            />
          }
        />
        <TooltipContent>Text color</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align='start' className='w-36'>
        {FONT_COLORS.map((fontColor) => (
          <DropdownMenuItem
            key={fontColor.value}
            onClick={() => {
              isolateText({
                at: rangeAt,
                metadata: {
                  value: { fontColor: fontColor.value },
                  policy: 'replace',
                },
              })
            }}
            onMouseDown={(event) => {
              event.preventDefault()
            }}
          >
            <span className={cn('size-3.5 rounded-sm', fontColor.swatch)} />
            {fontColor.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function InsertLinkButton() {
  const canEdit = useCanEdit()
  const selection = useSelection()
  const { insert } = useInlineNodes()
  const [open, setOpen] = useState(false)
  const [selectionAt, setSelectionAt] = useState<Selection | null>(null)
  const [href, setHref] = useState('')
  const [text, setText] = useState('')

  return (
    <Popover
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setSelectionAt(selection)
        } else {
          setHref('')
          setText('')
        }
        setOpen(nextOpen)
      }}
      open={open}
    >
      <Tooltip>
        <PopoverTrigger
          disabled={!canEdit}
          render={
            <TooltipTrigger
              render={
                <Button
                  disabled={!canEdit}
                  onMouseDown={(event) => {
                    event.preventDefault()
                  }}
                  size='icon'
                  variant='ghost'
                >
                  <Link className='size-3.5' />
                </Button>
              }
            />
          }
        />
        <TooltipContent>Insert link</TooltipContent>
      </Tooltip>
      <PopoverContent align='start'>
        <form
          className='flex flex-col gap-2.5'
          onSubmit={(event) => {
            event.preventDefault()
            const url = href.trim()
            if (url.length === 0) {
              return
            }

            insert({
              at: selectionAt,
              spec: {
                text: text.trim() || url,
                type: 'link',
                url: { href: url, title: '' },
              },
            })
            setOpen(false)
            setHref('')
            setText('')
          }}
        >
          <label className='flex flex-col gap-1'>
            <span>URL</span>
            <Input
              autoComplete='off'
              autoFocus={true}
              name='href'
              onChange={(event) => {
                setHref(event.target.value)
              }}
              placeholder='https://'
              required={true}
              type='url'
              value={href}
            />
          </label>
          <label className='flex flex-col gap-1'>
            <span>
              Text <span className='text-muted-foreground'>(optional)</span>
            </span>
            <Input
              autoComplete='off'
              name='text'
              onChange={(event) => {
                setText(event.target.value)
              }}
              placeholder='Link text'
              value={text}
            />
          </label>
          <Button size='sm' type='submit'>
            Insert
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

const COMMAND_GROUPS = ['Basic Blocks', 'Lists', 'Advanced'] as const

export type CommandItem = {
  disabled?: boolean
  extra?: string
  group: (typeof COMMAND_GROUPS)[number]
  icon: typeof Pilcrow
  id: string
  label: string
  run?: () => void
  search: string
}

function useInsertCommands(): CommandItem[] {
  const selection = useCursorSelection()

  const { mutate } = useBlocks()
  const { insert: insertParagraph, isEmpty: isParagraphEmpty } = useParagraphs()
  const { insert: insertHeading, isEmpty: isHeadingEmpty } = useHeadings()
  const { insert: insertDivider } = useDividers()
  const { insert: insertBulletListItem, isEmpty: isBulletListItemEmpty } =
    useBulletLists()
  const { insert: insertNumberedListItem, isEmpty: isNumberedListItemEmpty } =
    useNumberedLists()
  const { insert: insertCheckboxListItem, isEmpty: isCheckboxListItemEmpty } =
    useCheckboxLists()
  const { insert: insertQuote, isEmpty: isQuoteEmpty } = useQuotes()

  const insertOrMutate = useCallback(
    (
      isEmpty: (blockId: BlockId) => boolean,
      insertFn: () => void,
      mutateFn: (blockId: BlockId) => void,
    ): void => {
      if (selection !== null && isEmpty(selection.anchor.blockId)) {
        mutateFn(selection.anchor.blockId)
        return
      }

      insertFn()
    },
    [selection],
  )

  return [
    {
      group: 'Basic Blocks',
      icon: Pilcrow,
      id: 'paragraph',
      label: 'Paragraph',
      run: () =>
        insertOrMutate(
          isParagraphEmpty,
          () => insertParagraph(),
          (blockId) => mutate(blockId, { kind: 'to_paragraph' }),
        ),
      search: 'paragraph',
    },
    {
      group: 'Basic Blocks',
      icon: Quote,
      id: 'quote',
      label: 'Quote',
      run: () =>
        insertOrMutate(
          isQuoteEmpty,
          () => insertQuote(),
          (blockId) => mutate(blockId, { kind: 'to_quote' }),
        ),
      search: 'quote',
    },
    {
      group: 'Basic Blocks',
      icon: Heading1,
      id: 'heading-1',
      label: 'Heading 1',
      run: () =>
        insertOrMutate(
          isHeadingEmpty,
          () => insertHeading(1),
          (blockId) => mutate(blockId, { kind: 'to_heading', level: 1 }),
        ),
      search: 'heading 1',
    },
    {
      group: 'Basic Blocks',
      icon: Heading2,
      id: 'heading-2',
      label: 'Heading 2',
      run: () =>
        insertOrMutate(
          isHeadingEmpty,
          () => insertHeading(2),
          (blockId) => mutate(blockId, { kind: 'to_heading', level: 2 }),
        ),
      search: 'heading 2',
    },
    {
      group: 'Basic Blocks',
      icon: Heading3,
      id: 'heading-3',
      label: 'Heading 3',
      run: () =>
        insertOrMutate(
          isHeadingEmpty,
          () => insertHeading(3),
          (blockId) => mutate(blockId, { kind: 'to_heading', level: 3 }),
        ),
      search: 'heading 3',
    },
    {
      group: 'Basic Blocks',
      icon: Heading4,
      id: 'heading-4',
      label: 'Heading 4',
      run: () =>
        insertOrMutate(
          isHeadingEmpty,
          () => insertHeading(4),
          (blockId) => mutate(blockId, { kind: 'to_heading', level: 4 }),
        ),
      search: 'heading 4',
    },
    {
      group: 'Basic Blocks',
      icon: Heading5,
      id: 'heading-5',
      label: 'Heading 5',
      run: () =>
        insertOrMutate(
          isHeadingEmpty,
          () => insertHeading(5),
          (blockId) => mutate(blockId, { kind: 'to_heading', level: 5 }),
        ),
      search: 'heading 5',
    },
    {
      group: 'Basic Blocks',
      icon: Heading6,
      id: 'heading-6',
      label: 'Heading 6',
      run: () =>
        insertOrMutate(
          isHeadingEmpty,
          () => insertHeading(6),
          (blockId) => mutate(blockId, { kind: 'to_heading', level: 6 }),
        ),
      search: 'heading 6',
    },
    {
      group: 'Basic Blocks',
      icon: Minus,
      id: 'divider',
      label: 'Divider',
      run: () => insertDivider(),
      search: 'divider',
    },
    {
      group: 'Lists',
      icon: List,
      id: 'bullet-list',
      label: 'Bulleted List',
      run: () =>
        insertOrMutate(
          isBulletListItemEmpty,
          () => insertBulletListItem(),
          (blockId) => mutate(blockId, { kind: 'to_bullet_list_item' }),
        ),
      search: 'bulleted list',
    },
    {
      group: 'Lists',
      icon: ListOrdered,
      id: 'numbered-list',
      label: 'Numbered List',
      run: () =>
        insertOrMutate(
          isNumberedListItemEmpty,
          () => insertNumberedListItem(),
          (blockId) => mutate(blockId, { kind: 'to_numbered_list_item' }),
        ),
      search: 'numbered list',
    },
    {
      extra: '(alpha)',
      group: 'Lists',
      icon: ListOrdered,
      id: 'numbered-list-alpha',
      label: 'Numbered List',
      run: () =>
        insertOrMutate(
          isNumberedListItemEmpty,
          () => insertNumberedListItem({ variant: 'alpha' }),
          (blockId) =>
            mutate(blockId, {
              kind: 'to_numbered_list_item',
              variant: 'alpha',
            }),
        ),
      search: 'numbered list alpha',
    },
    {
      extra: '(roman)',
      group: 'Lists',
      icon: ListOrdered,
      id: 'numbered-list-roman',
      label: 'Numbered List',
      run: () =>
        insertOrMutate(
          isNumberedListItemEmpty,
          () => insertNumberedListItem({ variant: 'roman' }),
          (blockId) =>
            mutate(blockId, {
              kind: 'to_numbered_list_item',
              variant: 'roman',
            }),
        ),
      search: 'numbered list roman',
    },
    {
      group: 'Lists',
      icon: SquareCheck,
      id: 'checkbox-list',
      label: 'Checkbox List',
      run: () =>
        insertOrMutate(
          isCheckboxListItemEmpty,
          () => insertCheckboxListItem(),
          (blockId) =>
            mutate(blockId, {
              kind: 'to_checkbox_list_item',
            }),
        ),
      search: 'checkbox list',
    },
    {
      disabled: true,
      group: 'Advanced',
      icon: Code,
      id: 'code',
      label: 'Code',
      search: 'code',
    },
  ]
}

export function CommandMenuItems({
  commands,
  onSelect,
  selectedId,
}: {
  commands: CommandItem[]
  onSelect: (command: CommandItem) => void
  selectedId?: string
}) {
  return COMMAND_GROUPS.map((group, groupIndex) => {
    const items = commands.filter((command) => command.group === group)
    if (items.length === 0) {
      return null
    }

    const hasPreviousGroup = COMMAND_GROUPS.slice(0, groupIndex).some(
      (previousGroup) =>
        commands.some((command) => command.group === previousGroup),
    )

    return (
      <Fragment key={group}>
        {hasPreviousGroup ? <DropdownMenuSeparator /> : null}
        <DropdownMenuGroup>
          <DropdownMenuLabel>{group}</DropdownMenuLabel>
          {items.map((command) => {
            const Icon = command.icon
            const selected = command.id === selectedId

            return (
              <DropdownMenuItem
                className={cn(selected && 'bg-muted')}
                disabled={command.disabled}
                key={command.id}
                onClick={() => onSelect(command)}
                onMouseDown={(event) => {
                  event.preventDefault()
                }}
              >
                <Icon className='size-3.5' />
                {command.label}
                {command.extra ? (
                  <>
                    {' '}
                    <span className='text-muted-foreground text-xs'>
                      {command.extra}
                    </span>
                  </>
                ) : null}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
      </Fragment>
    )
  })
}

function FloatingToolbar() {
  const activeRange = useDomActiveRange()
  const focused = useIsFocused()
  const addThread = useAddThread()

  const open = activeRange !== null && focused
  const anchor =
    activeRange === null
      ? null
      : {
          getBoundingClientRect: () => activeRange.getBoundingClientRect(),
          getClientRects: () => activeRange.getClientRects(),
        }

  return (
    <Popover modal={false} open={open}>
      <PopoverContent
        align='center'
        anchor={anchor}
        className='w-fit p-1'
        finalFocus={false}
        initialFocus={false}
        side='top'
        sideOffset={6}
      >
        <div className='flex items-center gap-2'>
          <MarkToggleButton
            mark='bold'
            tooltipContent={
              <span>
                Bold <Kbd>⌘+B</Kbd>
              </span>
            }
          >
            <Bold className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='italic'
            tooltipContent={
              <span>
                Italic <Kbd>⌘+I</Kbd>
              </span>
            }
          >
            <Italic className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='strikethrough'
            tooltipContent={
              <span>
                Strikethrough <Kbd>⌘+S</Kbd>
              </span>
            }
          >
            <Strikethrough className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='underline'
            tooltipContent={
              <span>
                Underline <Kbd>⌘+U</Kbd>
              </span>
            }
          >
            <Underline className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='code'
            tooltipContent={
              <span>
                Code <Kbd>⌘+E</Kbd>
              </span>
            }
          >
            <CodeXml className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='subscript'
            tooltipContent={
              <span>
                Subscript <Kbd>⌘+,</Kbd>
              </span>
            }
          >
            <Subscript className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='superscript'
            tooltipContent={
              <span>
                Superscript <Kbd>⌘+.</Kbd>
              </span>
            }
          >
            <Superscript className='size-3.5' />
          </MarkToggleButton>
          <Separator orientation='vertical' />
          <ActionButton
            disabled={!open}
            onClick={() => {
              addThread()
            }}
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            tooltipContent='Start discussion'
          >
            <MessageSquarePlus className='size-3.5' />
          </ActionButton>
          <Separator orientation='vertical' />
          <EmojiPickerButton />
          <InsertLinkButton />
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function Toolbar() {
  const canEdit = useCanEdit()
  const setEditable = useSetEditable()

  const { clear, replace } = useDocument()
  const isDocumentEmpty = useIsDocumentEmpty()
  const { canUndo, canRedo, undo, redo } = useHistory()
  const commands = useInsertCommands()
  const range = useRangeSelection()
  const addThread = useAddThread()

  const blockTypeLabel = useBlockTypeLabelFromSelection()

  const { toggle } = useMarks()

  useHotkeys(
    'mod+b',
    (event) => {
      event.preventDefault()
      toggle('bold')
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  useHotkeys(
    'mod+i',
    (event) => {
      event.preventDefault()
      toggle('italic')
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  useHotkeys(
    'mod+s',
    (event) => {
      event.preventDefault()
      toggle('strikethrough')
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  useHotkeys(
    'mod+u',
    (event) => {
      event.preventDefault()
      toggle('underline')
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  useHotkeys(
    'mod+e',
    (event) => {
      event.preventDefault()
      toggle('code')
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  useHotkeys(
    'mod+,',
    (event) => {
      event.preventDefault()
      toggle('subscript')
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  useHotkeys(
    'mod+.',
    (event) => {
      event.preventDefault()
      toggle('superscript')
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  useHotkeys(
    'mod+j',
    (event) => {
      event.preventDefault()
      addThread()
    },
    { enableOnContentEditable: true, enabled: canEdit },
  )

  return (
    <div className='border-border flex w-full items-center justify-between gap-2 border-b px-1.5 py-2'>
      <div className='flex w-full items-center gap-1.5'>
        <div className='flex items-center'>
          <ActionButton
            disabled={!canUndo}
            onClick={undo}
            tooltipContent={
              <span>
                Undo <Kbd>⌘+Z</Kbd>
              </span>
            }
          >
            <Undo2 className='size-3.5' />
          </ActionButton>
          <ActionButton
            disabled={!canRedo}
            onClick={redo}
            tooltipContent={
              <span>
                Redo <Kbd>⌘+Y</Kbd>
              </span>
            }
          >
            <Redo2 className='size-3.5' />
          </ActionButton>
        </div>
        <Separator orientation='vertical' />
        <div className='flex items-center'>
          <MarkToggleButton
            mark='bold'
            tooltipContent={
              <span>
                Bold <Kbd>⌘+B</Kbd>
              </span>
            }
          >
            <Bold className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='italic'
            tooltipContent={
              <span>
                Italic <Kbd>⌘+I</Kbd>
              </span>
            }
          >
            <Italic className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='strikethrough'
            tooltipContent={
              <span>
                Strikethrough <Kbd>⌘+S</Kbd>
              </span>
            }
          >
            <Strikethrough className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='underline'
            tooltipContent={
              <span>
                Underline <Kbd>⌘+U</Kbd>
              </span>
            }
          >
            <Underline className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='code'
            tooltipContent={
              <span>
                Code <Kbd>⌘+E</Kbd>
              </span>
            }
          >
            <CodeXml className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='subscript'
            tooltipContent={
              <span>
                Subscript <Kbd>⌘+,</Kbd>
              </span>
            }
          >
            <Subscript className='size-3.5' />
          </MarkToggleButton>
          <MarkToggleButton
            mark='superscript'
            tooltipContent={
              <span>
                Superscript <Kbd>⌘+.</Kbd>
              </span>
            }
          >
            <Superscript className='size-3.5' />
          </MarkToggleButton>
        </div>
        <Separator orientation='vertical' />
        <div className='flex items-center'>
          <ActionButton
            disabled={!canEdit || range === null}
            onClick={() => {
              addThread()
            }}
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            tooltipContent='Start discussion'
          >
            <MessageSquarePlus className='size-3.5' />
          </ActionButton>
        </div>
        <Separator orientation='vertical' />
        <div className='flex items-center'>
          <DropdownMenu>
            <Tooltip>
              <DropdownMenuTrigger
                render={
                  <TooltipTrigger
                    render={
                      <Button variant='ghost'>
                        <Plus className='size-3.5' />
                        <ChevronDown className='size-3.5' />
                      </Button>
                    }
                  />
                }
              />
              <TooltipContent>Insert</TooltipContent>
            </Tooltip>
            <DropdownMenuContent className='w-48' align='start'>
              <CommandMenuItems
                commands={commands}
                onSelect={(command) => command.run?.()}
              />
            </DropdownMenuContent>
          </DropdownMenu>
          <EmojiPickerButton />
          <FontColorMenu />
          <InsertLinkButton />
        </div>
        <Separator orientation='vertical' />
        <div className='flex items-center'>
          <Button variant='ghost' size='icon' disabled>
            <TextAlignStart className='size-3.5' />
          </Button>
          <Button variant='ghost' size='icon' disabled>
            <TextAlignCenter className='size-3.5' />
          </Button>
          <Button variant='ghost' size='icon' disabled>
            <TextAlignEnd className='size-3.5' />
          </Button>
          <Button variant='ghost' size='icon' disabled>
            <TextAlignJustify className='size-3.5' />
          </Button>
        </div>
        <Separator orientation='vertical' />
        <div className='flex items-center'>
          <Tooltip>
            <TooltipTrigger
              render={
                <Toggle
                  pressed={!canEdit}
                  variant='outline'
                  size='sm'
                  onPressedChange={() => setEditable(!canEdit)}
                  className='border-0'
                >
                  {canEdit ? (
                    <LockOpen className='size-3.5' />
                  ) : (
                    <Lock className='size-3.5' />
                  )}
                </Toggle>
              }
            />
            <TooltipContent>
              {canEdit ? 'Disable editing' : 'Enable editing'}
            </TooltipContent>
          </Tooltip>
          <Badge variant={canEdit ? 'default' : 'secondary'}>
            {canEdit ? (
              <span className='inline-flex items-center gap-1'>
                <BadgeCheck className='size-3.5' />
                Editable
              </span>
            ) : (
              <span className='inline-flex items-center gap-1'>
                <PencilOff className='size-3.5' />
                Read-only mode
              </span>
            )}
          </Badge>
        </div>
        <Separator orientation='vertical' />
        <div className='flex items-center'>
          <MarkdownExportButton
            resolveMentionsText={(entityIds) => {
              const users = USERS.filter((user) => entityIds.includes(user.id))
              return Object.fromEntries(
                users.map((user) => [user.id, `@${user.fullName}`]),
              )
            }}
          />
          <ActionButton
            disabled={!canEdit}
            onClick={() =>
              replace({
                blocks: [
                  {
                    type: 'heading',
                    level: 1,
                    content: [
                      {
                        type: 'text',
                        text: 'Congrats 🎉 Document replaced!',
                      },
                    ],
                  },
                  {
                    type: 'divider',
                  },
                  {
                    content: [
                      {
                        text: '',
                        type: 'text',
                      },
                    ],
                    type: 'paragraph',
                  },
                ],
              })
            }
            tooltipContent='Replace document'
          >
            <Replace className='size-3.5' />
          </ActionButton>
          <ActionButton
            disabled={!canEdit || isDocumentEmpty}
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={() => clear()}
            tooltipContent='Clear document'
          >
            <Eraser className='size-3.5' />
          </ActionButton>
        </div>
        <Separator orientation='vertical' />
        <div className='flex items-center'>
          {blockTypeLabel ? (
            <Badge variant='secondary'>{blockTypeLabel}</Badge>
          ) : null}
        </div>
      </div>
      <div className='flex items-center gap-1.5'>
        <ThemeSwitcher />
      </div>
    </div>
  )
}

const editableBlockContentClassName = cn(
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true]]:caret-cyan-500',
  `[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:[content:attr(dactylo-block-placeholder)/'']`,
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:pointer-events-none',
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:max-w-full',
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:min-h-[1em]',
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:p-0',
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:text-muted-foreground',
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:whitespace-break-spaces',
  '[&_[dactylo-block-content][data-dactylo-block-content-editable=true][data-empty=true][data-active=true]]:after:wrap-break-word',
)

const markClassName = cn(
  'data-[dactylo-italic-mark=true]:italic',
  'data-[dactylo-bold-mark=true]:font-extrabold',
  '[&[data-dactylo-code-mark=true]:not([data-dactylo-editable-node-empty=true])]:p-0.5',
  'data-[dactylo-code-mark=true]:bg-muted',
  'data-[dactylo-code-mark=true]:rounded-sm',
  'data-[dactylo-code-mark=true]:font-mono',
  'data-[dactylo-code-mark=true]:text-sm',
  'data-[dactylo-code-mark=true]:text-red-600',
  'data-[dactylo-strikethrough-mark=true]:line-through',
  'data-[dactylo-subscript-mark=true]:align-sub',
  'data-[dactylo-superscript-mark=true]:align-super',
  'data-[dactylo-underline-mark=true]:underline',
)

export function ParagraphBlock(props: ComposerParagraphBlockProps) {
  const { block } = props

  return (
    <Composer.ParagraphBlock
      {...props}
      className={cn('flex flex-col px-1.5', editableBlockContentClassName, {
        'text-base': block.metadata.fontSize === '16px',
      })}
    />
  )
}

export function QuoteBlockMarkerBorder(
  props: ComposerQuoteBlockMarkerBorderProps,
) {
  return <Separator {...props} orientation='vertical' className='w-0.5!' />
}

export function QuoteBlock(props: ComposerQuoteBlockProps) {
  return (
    <Composer.QuoteBlock
      {...props}
      components={{
        MarkerBorder: QuoteBlockMarkerBorder,
      }}
      className={cn(
        'flex flex-row items-stretch gap-2 px-1.5',
        '**:[[dactylo-quote-block-marker]]:flex',
        '**:[[dactylo-quote-block-marker]]:shrink-0',
        '**:[[dactylo-quote-block-marker]]:items-stretch',
        '**:[[dactylo-block-content]]:min-w-0',
        '**:[[dactylo-block-content]]:flex-1',
        '**:[[dactylo-block-content]]:text-muted-foreground',
        editableBlockContentClassName,
      )}
    />
  )
}

export function HeadingBlock(props: ComposerHeadingBlockProps) {
  return (
    <Composer.HeadingBlock
      {...props}
      className={cn(
        'flex flex-col px-1.5',
        'data-[dactylo-heading-block-level=1]:pt-7.5 data-[dactylo-heading-block-level=1]:pb-1.5',
        'data-[dactylo-heading-block-level=1]:text-5xl',
        'data-[dactylo-heading-block-level=1]:font-semibold',
        'data-[dactylo-heading-block-level=1]:tracking-tight',
        'data-[dactylo-heading-block-level=2]:pt-6.5 data-[dactylo-heading-block-level=2]:pb-1.5',
        'data-[dactylo-heading-block-level=2]:text-3xl',
        'data-[dactylo-heading-block-level=2]:font-semibold',
        'data-[dactylo-heading-block-level=2]:tracking-tight',
        'data-[dactylo-heading-block-level=3]:pt-5.5 data-[dactylo-heading-block-level=3]:pb-1.5',
        'data-[dactylo-heading-block-level=3]:text-2xl',
        'data-[dactylo-heading-block-level=3]:font-semibold',
        'data-[dactylo-heading-block-level=3]:tracking-tight',
        'data-[dactylo-heading-block-level=4]:pt-4.5 data-[dactylo-heading-block-level=4]:pb-1.5',
        'data-[dactylo-heading-block-level=4]:text-xl',
        'data-[dactylo-heading-block-level=4]:font-semibold',
        'data-[dactylo-heading-block-level=4]:tracking-tight',
        'data-[dactylo-heading-block-level=5]:pt-4 data-[dactylo-heading-block-level=5]:pb-1.5',
        'data-[dactylo-heading-block-level=5]:text-lg',
        'data-[dactylo-heading-block-level=5]:font-semibold',
        'data-[dactylo-heading-block-level=5]:tracking-tight',
        'data-[dactylo-heading-block-level=6]:pt-4 data-[dactylo-heading-block-level=6]:pb-1.5',
        'data-[dactylo-heading-block-level=6]:text-base',
        'data-[dactylo-heading-block-level=6]:font-semibold',
        'data-[dactylo-heading-block-level=6]:tracking-tight',
        editableBlockContentClassName,
      )}
    />
  )
}

export function BulletListItemBlockMarkerDot(
  props: ComposerBulletListItemBlockMarkerDotProps,
) {
  return (
    <div {...props} className='size-1.5 shrink-0 rounded-full bg-current' />
  )
}

export function BulletListItemBlock(props: ComposerBulletListItemBlockProps) {
  return (
    <Composer.BulletListItemBlock
      {...props}
      components={{
        MarkerDot: BulletListItemBlockMarkerDot,
      }}
      className={cn(
        'flex flex-row items-center gap-2 px-1.5',
        '**:[[dactylo-bullet-list-item-marker]]:flex',
        '**:[[dactylo-bullet-list-item-marker]]:flex-col',
        '**:[[dactylo-bullet-list-item-marker]]:justify-center',
        '**:[[dactylo-bullet-list-item-marker]]:items-center',
        '**:[[dactylo-bullet-list-item-marker]]:p-1.5',
        '**:[[dactylo-block-content]]:min-w-0',
        '**:[[dactylo-block-content]]:flex-1',
        editableBlockContentClassName,
      )}
    />
  )
}

export function NumberedListItemBlockMarkerNumbering({
  numbering,
  ...props
}: ComposerNumberedListItemBlockMarkerNumberingProps) {
  return (
    <div {...props} className='shrink-0 select-none'>
      {numbering}
    </div>
  )
}

export function NumberedListItemBlock(
  props: ComposerNumberedListItemBlockProps,
) {
  return (
    <Composer.NumberedListItemBlock
      {...props}
      components={{
        MarkerNumbering: NumberedListItemBlockMarkerNumbering,
      }}
      className={cn(
        'flex flex-row items-center gap-2 px-1.5',
        '**:[[dactylo-numbered-list-item-marker]]:flex',
        '**:[[dactylo-numbered-list-item-marker]]:flex-col',
        '**:[[dactylo-numbered-list-item-marker]]:justify-center',
        '**:[[dactylo-numbered-list-item-marker]]:items-center',
        '**:[[dactylo-numbered-list-item-marker]]:p-1',
        '**:[[dactylo-block-content]]:min-w-0',
        '**:[[dactylo-block-content]]:flex-1',
        editableBlockContentClassName,
      )}
    />
  )
}

export function CheckboxListItemCheckbox({
  disabled,
  checked,
  onCheckedChange,
  ...props
}: ComposerCheckboxListItemCheckboxProps) {
  return (
    <Checkbox
      {...props}
      className='size-4.5 cursor-pointer rounded-md'
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
    />
  )
}

export function CheckboxListItemBlock(
  props: ComposerCheckboxListItemBlockProps,
) {
  return (
    <Composer.CheckboxListItemBlock
      {...props}
      components={{
        Checkbox: CheckboxListItemCheckbox,
      }}
      className={cn(
        'flex flex-row items-center gap-2 px-1.5',
        '**:[[dactylo-checkbox-list-item-marker]]:flex',
        '**:[[dactylo-checkbox-list-item-marker]]:flex-col',
        '**:[[dactylo-checkbox-list-item-marker]]:justify-center',
        '**:[[dactylo-checkbox-list-item-marker]]:items-center',
        '**:[[dactylo-checkbox-list-item-marker]]:p-1.5',
        'data-[dactylo-checkbox-list-item-checked=true]:**:[[dactylo-block-content]]:text-muted-foreground',
        'data-[dactylo-checkbox-list-item-checked=true]:**:[[dactylo-block-content]]:line-through',
        'data-[dactylo-checkbox-list-item-checked=true]:**:[[dactylo-mention-node]]:line-through',
        '**:[[dactylo-block-content]]:min-w-0',
        '**:[[dactylo-block-content]]:flex-1',
        editableBlockContentClassName,
      )}
    />
  )
}

export function DividerBlockSeparator(
  props: ComposerDividerBlockSeparatorProps,
) {
  return <Separator {...props} className='shrink-0' />
}

export function DividerBlock(props: ComposerDividerBlockProps) {
  return (
    <Composer.DividerBlock
      {...props}
      components={{
        Separator: DividerBlockSeparator,
      }}
      className={cn(
        'flex w-full flex-col',
        '**:[[dactylo-block-content]]:flex **:[[dactylo-block-content]]:flex-col',
        '**:[[dactylo-block-content]]:items-center **:[[dactylo-block-content]]:justify-center',
        '**:[[dactylo-block-content]]:py-2',
      )}
    />
  )
}

export function TextNode(props: ComposerTextNodeProps) {
  const { node } = props
  const { fontColor } = node.metadata

  return (
    <Composer.TextNode
      {...props}
      className={cn(
        markClassName,
        fontColor ? FONT_COLOR_CLASS_NAME[fontColor] : undefined,
        '**:[[dactylo-inline-query-node]]:bg-muted/90',
        '**:[[dactylo-inline-query-node]]:rounded-sm',
        '**:[[dactylo-inline-query-node]]:p-1',
        "**:[[dactylo-inline-query-node][data-empty=true]]:after:content-['type_to_search']",
        '**:[[dactylo-inline-query-node][data-empty=true]]:after:pointer-events-none',
        '**:[[dactylo-inline-query-node][data-empty=true]]:after:text-muted-foreground',
      )}
    />
  )
}

export function LinkNode(props: ComposerLinkNodeProps) {
  return (
    <Composer.LinkNode
      {...props}
      className={cn(
        'text-cyan-500 underline decoration-cyan-500 underline-offset-2',
        'hover:text-cyan-400 hover:decoration-cyan-400',
        'data-[dactylo-link-clickable=true]:cursor-pointer',
        'data-[dactylo-link-clickable=false]:cursor-default',
        markClassName,
      )}
    />
  )
}

export function MentionNode(props: ComposerMentionNodeProps) {
  const { mentions } = useEditorConfig()
  const { entity } = props.node

  return (
    <HoverCard>
      <Composer.MentionNode
        {...props}
        className={cn(
          'bg-muted text-foreground font-sm relative inline-flex cursor-pointer items-center gap-1 rounded-sm border p-0.5 text-xs',
          'data-[selected=true]:selection:bg-transparent',
          'data-[selected=true]:selection:text-accent-foreground',
          'data-[selected=true]:after:[content:""]',
          'data-[selected=true]:after:absolute',
          'data-[selected=true]:after:-top-1.5',
          'data-[selected=true]:after:-left-1',
          'data-[selected=true]:after:-right-1',
          'data-[selected=true]:after:-bottom-1',
          'data-[selected=true]:after:bg-cyan-500/70',
          "**:[[dactylo-inline-query-node][data-empty=true]]:after:content-['type_to_search']",
          '**:[[dactylo-inline-query-node][data-empty=true]]:after:pointer-events-none',
          '**:[[dactylo-inline-query-node][data-empty=true]]:after:text-muted-foreground',
        )}
      >
        <HoverCardTrigger>
          <span className='text-foreground'>
            {mentions.character}_{entity.data.fullName}
          </span>
        </HoverCardTrigger>
      </Composer.MentionNode>
      <HoverCardContent>
        <div className='font-semibold'>{entity.id}</div>
        <div className='text-muted-foreground mt-1 text-xs'>
          {entity.data.role}
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

export function MentionSuggestions() {
  const { anchor, bufferedText, confirm, dismiss, isBuffering } = useMention()
  const query = (bufferedText ?? '').trim().toLowerCase()
  const suggestions =
    query === ''
      ? USERS
      : USERS.filter(
          (user) =>
            user.fullName.toLowerCase().includes(query) ||
            user.id.toLowerCase().includes(query),
        )

  const [activeIndex, setActiveIndex] = useState(0)
  const [highlightedQuery, setHighlightedQuery] = useState(query)

  if (highlightedQuery !== query) {
    setHighlightedQuery(query)
    setActiveIndex(0)
  }

  const open = isBuffering && anchor !== null

  const confirmPerson = (user: (typeof USERS)[number]) => {
    confirm({
      entity: {
        data: {
          email: user.id,
          fullName: user.fullName,
          role: user.role,
        },
        id: user.id,
      },
    })
  }

  useHotkeys(
    'enter',
    (event) => {
      event.preventDefault()
      const person = suggestions[activeIndex]
      if (!person) {
        return
      }
      confirmPerson(person)
    },
    {
      enableOnContentEditable: true,
      enabled: isBuffering,
      preventDefault: true,
    },
    [activeIndex, confirm, suggestions],
  )

  useHotkeys(
    'down',
    (event) => {
      event.preventDefault()
      if (suggestions.length === 0) {
        return
      }
      setActiveIndex((index) => (index + 1) % suggestions.length)
    },
    {
      enableOnContentEditable: true,
      enabled: isBuffering,
      preventDefault: true,
    },
    [suggestions],
  )

  useHotkeys(
    'up',
    (event) => {
      event.preventDefault()
      if (suggestions.length === 0) {
        return
      }
      setActiveIndex(
        (index) => (index - 1 + suggestions.length) % suggestions.length,
      )
    },
    {
      enableOnContentEditable: true,
      enabled: isBuffering,
      preventDefault: true,
    },
    [suggestions],
  )

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isBuffering) {
          dismiss()
        }
      }}
      open={open}
    >
      <DropdownMenuContent
        align='start'
        anchor={anchor}
        className='bg-background w-72'
        finalFocus={false}
        initialFocus={false}
        side='bottom'
        sideOffset={6}
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>Coworkers</DropdownMenuLabel>
          <DropdownMenuItem disabled>
            <UserRoundPlus className='size-4' />
            <span className='text-muted-foreground text-sm font-medium'>
              {bufferedText}&hellip;
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {suggestions.length === 0 ? (
            <DropdownMenuItem disabled>No coworkers found</DropdownMenuItem>
          ) : (
            suggestions.map((person, index) => {
              const selected = index === activeIndex

              return (
                <DropdownMenuItem
                  className={cn('gap-2', selected && 'bg-muted')}
                  key={person.id}
                  onClick={() => confirmPerson(person)}
                  onMouseDown={(event) => {
                    event.preventDefault()
                  }}
                >
                  <Avatar size='sm'>
                    <AvatarFallback className='bg-violet-100 text-violet-800'>
                      {getInitials(person.fullName)}
                    </AvatarFallback>
                    <AvatarBadge className='bg-green-600 dark:bg-green-800' />
                  </Avatar>
                  <span className='min-w-0 truncate'>{person.fullName}</span>
                  <span className='text-muted-foreground text-xs'>
                    {person.role}
                  </span>
                </DropdownMenuItem>
              )
            })
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function CommandTriggerSuggestions() {
  const { commandTrigger } = useEditorConfig()
  const { anchor, bufferedText, confirm, dismiss, isBuffering } =
    useCommandTrigger()
  const commands = useInsertCommands()

  const query = (bufferedText ?? '').trim().toLowerCase()
  const suggestions =
    query === ''
      ? commands
      : commands.filter((command) => command.search.includes(query))
  const enabledSuggestions = suggestions.filter((command) => !command.disabled)

  const [activeIndex, setActiveIndex] = useState(0)
  const [highlightedQuery, setHighlightedQuery] = useState(query)

  if (highlightedQuery !== query) {
    setHighlightedQuery(query)
    setActiveIndex(0)
  }

  const open = isBuffering && anchor !== null
  const activeCommand = enabledSuggestions[activeIndex]

  const applyCommand = (command: CommandItem) => {
    if (command.disabled || !command.run) {
      return
    }
    if (!confirm()) {
      return
    }
    command.run()
  }

  useHotkeys(
    'enter',
    (event) => {
      event.preventDefault()
      if (!activeCommand) {
        return
      }
      applyCommand(activeCommand)
    },
    {
      enableOnContentEditable: true,
      enabled: isBuffering,
      preventDefault: true,
    },
    [activeCommand, confirm],
  )

  useHotkeys(
    'down',
    (event) => {
      event.preventDefault()
      if (enabledSuggestions.length === 0) {
        return
      }
      setActiveIndex((index) => (index + 1) % enabledSuggestions.length)
    },
    {
      enableOnContentEditable: true,
      enabled: isBuffering,
      preventDefault: true,
    },
    [enabledSuggestions],
  )

  useHotkeys(
    'up',
    (event) => {
      event.preventDefault()
      if (enabledSuggestions.length === 0) {
        return
      }
      setActiveIndex(
        (index) =>
          (index - 1 + enabledSuggestions.length) % enabledSuggestions.length,
      )
    },
    {
      enableOnContentEditable: true,
      enabled: isBuffering,
      preventDefault: true,
    },
    [enabledSuggestions],
  )

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isBuffering) {
          dismiss()
        }
      }}
      open={open}
    >
      <DropdownMenuContent
        align='start'
        anchor={anchor}
        className='w-48'
        finalFocus={false}
        initialFocus={false}
        side='bottom'
        sideOffset={6}
      >
        <DropdownMenuGroup>
          <DropdownMenuItem disabled>
            <span className='text-muted-foreground text-sm font-medium'>
              {commandTrigger.character}
              {bufferedText}&hellip;
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {suggestions.length === 0 ? (
          <DropdownMenuItem disabled>No commands found</DropdownMenuItem>
        ) : (
          <CommandMenuItems
            commands={suggestions}
            onSelect={applyCommand}
            selectedId={activeCommand?.id}
          />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function EmojisTriggerSuggestions() {
  const { anchor, bufferedText, confirm, dismiss, isBuffering } =
    useEmojisTrigger()
  const pickerRef = useRef<HTMLDivElement>(null)

  const open = isBuffering && anchor !== null

  // @todo: finds a better DX for this.
  useHotkeys(
    'enter',
    (event) => {
      event.preventDefault()
      const emoji = pickerRef.current
        ?.querySelector('[role="gridcell"]')
        ?.textContent?.trim()
      if (!emoji) {
        return
      }
      confirm(emoji)
    },
    {
      enableOnContentEditable: true,
      enabled: isBuffering,
      preventDefault: true,
    },
    [confirm],
  )

  return (
    <Popover
      modal={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isBuffering) {
          dismiss()
        }
      }}
      open={open}
    >
      <PopoverContent
        align='start'
        anchor={anchor}
        className='w-fit overflow-hidden p-0'
        finalFocus={false}
        initialFocus={false}
        onMouseDown={(event) => {
          event.preventDefault()
        }}
        side='bottom'
        sideOffset={6}
      >
        <div ref={pickerRef}>
          <EditorEmojiPicker
            noSearch={true}
            onEmojiSelect={confirm}
            search={bufferedText ?? ''}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}

function CommentInput({ threadId }: { threadId: string }) {
  const patchThread = usePatchThread()

  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus()
    }
  }, [])

  const handleSubmit = useCallback(
    (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      if (!inputRef.current) {
        return
      }

      patchThread(threadId, {
        body: inputRef.current.value,
      })
    },
    [patchThread, threadId],
  )

  return (
    <form onSubmit={handleSubmit}>
      <Input
        ref={inputRef}
        placeholder='Reply…'
        className='w-full'
        autoComplete='off'
        autoFocus={true}
      />
    </form>
  )
}

function DiscussionsSidebar() {
  const canEdit = useCanEdit()
  const resolveThread = useResolveThread()
  const removeThread = useRemoveThread()
  const unresolved = useUnresolvedDiscussions({
    resolveMentionsText: (entityIds) => {
      const users = USERS.filter((user) => entityIds.includes(user.id))
      return Object.fromEntries(
        users.map((user) => [user.id, `@${user.fullName}`]),
      )
    },
  })

  return (
    <aside className='border-border flex w-64 shrink-0 flex-col border-l px-3 py-2'>
      <div className='text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase'>
        Unresolved discussions
      </div>
      {unresolved.length === 0 ? (
        <p className='text-muted-foreground text-sm'>
          No unresolved discussions
        </p>
      ) : (
        <ul className='flex flex-col gap-2 overflow-y-auto'>
          {unresolved.map((discussion) => {
            const thread = THREADS.find((d) => discussion.id === d.id)
            if (!thread) {
              return null
            }

            const threadAuthor = USERS.find(
              (user) => user.id === thread.authorId,
            )

            return (
              <li
                className={cn(
                  'flex cursor-pointer flex-col gap-1.5 rounded-md p-2',
                  'bg-muted/50 hover:bg-muted transition-colors duration-200 ease-linear',
                )}
                key={thread.id}
              >
                <div className='flex items-center justify-between pb-2'>
                  {threadAuthor ? (
                    <Avatar size='sm'>
                      <AvatarFallback className='bg-violet-100 text-violet-800'>
                        {getInitials(threadAuthor.fullName)}
                      </AvatarFallback>
                    </Avatar>
                  ) : null}
                  <ButtonGroup aria-label='Thread actions' className='self-end'>
                    <Button
                      aria-label='Resolve'
                      disabled={!canEdit}
                      onClick={() => {
                        resolveThread(thread.id)
                      }}
                      size='icon-xs'
                      variant='outline'
                    >
                      <Check />
                    </Button>
                    <Button
                      aria-label='Delete'
                      size='icon-xs'
                      variant='outline'
                      onClick={() => {
                        removeThread(thread.id)
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </ButtonGroup>
                </div>
                <div className='border-border flex items-center justify-between gap-2 border-b pb-2'>
                  <p className='text-muted-foreground line-clamp-2 border-l-2 border-amber-400 pl-2 text-xs'>
                    &ldquo;{discussion.text}&rdquo;
                  </p>
                </div>
                <div className='flex min-w-0 flex-1 flex-col gap-2'>
                  {thread.comments.map((comment) => {
                    const commentAuthor = USERS.find(
                      (user) => user.id === comment.authorId,
                    )

                    return (
                      <div
                        key={comment.id}
                        className={cn(
                          'border-border flex flex-col gap-1 border-b pb-2',
                          'last:border-b-0 last:pb-0',
                        )}
                      >
                        {commentAuthor ? (
                          <div className='text-muted-foreground truncate text-xs font-medium'>
                            {commentAuthor.fullName}
                          </div>
                        ) : null}
                        {discussion.data.pending ? (
                          <CommentInput threadId={thread.id} />
                        ) : (
                          <p className='text-sm'>{comment.body}</p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}

export function Editor({
  className,
  initialContent,
  ...props
}: React.ComponentProps<'div'> & { initialContent?: DocumentJsonInput }) {
  return (
    <div
      className={cn('relative flex w-full max-w-7xl flex-col', className)}
      {...props}
    >
      <Composer.Root
        placeholder='Start writing something…'
        clientOnly={true}
        debug={true}
        className='dark:shadow-accent relative flex w-full flex-col gap-2 rounded-md shadow-xs'
        paragraph={{ initialMetadata: { fontSize: '16px' } }}
        mentions={{ enabled: true }}
        commandTrigger={{ enabled: true, abortOnConsecutiveSpaces: true }}
        emojisTrigger={{ enabled: true, abortOnConsecutiveSpaces: true }}
        initialContent={
          initialContent ?? {
            blocks: [
              {
                content: [
                  {
                    text: 'Welcome to Dactylo 🚀',
                    type: 'text',
                  },
                ],
                level: 1,
                type: 'heading',
              },
              {
                type: 'quote',
                content: [
                  {
                    type: 'text',
                    text: '"🇫🇷 dactylo (dactylographie)" - is the action of typing text onto a keyboard.',
                  },
                ],
              },
              {
                type: 'divider',
              },
              {
                content: [
                  {
                    text: 'Type ',
                    type: 'text',
                    discussions: [
                      {
                        id: 'thread-1',
                        data: {
                          pending: false,
                          authorId: 'aurelien@liveblocks.io',
                        },
                      },
                    ],
                  },
                  {
                    marks: { code: true },
                    text: '/',
                    type: 'text',
                  },
                  {
                    text: ' to open the command menu and discover blocks and features.',
                    type: 'text',
                  },
                ],
                type: 'paragraph',
              },
              {
                type: 'checkbox_list_item',
                checked: false,
                content: [{ type: 'text', text: 'Try markdown shortcuts' }],
              },
              {
                type: 'checkbox_list_item',
                checked: false,
                content: [{ type: 'text', text: 'Try a slash command' }],
              },
              {
                type: 'checkbox_list_item',
                checked: false,
                content: [{ type: 'text', text: 'Mention someone' }],
              },
              {
                type: 'checkbox_list_item',
                checked: false,
                content: [
                  { type: 'text', text: 'Type ' },
                  {
                    marks: { code: true },
                    text: ':',
                    type: 'text',
                  },
                  { type: 'text', text: ' to insert an emoji' },
                ],
              },
              {
                type: 'divider',
              },
              {
                content: [{ text: 'Make it yours 🪄', type: 'text' }],
                level: 3,
                type: 'heading',
              },
              {
                content: [
                  {
                    text: '',
                    type: 'text',
                  },
                ],
                type: 'paragraph',
              },
            ],
          }
        }
        onChange={(json) => {
          console.log('document changed', json)
        }}
        onChangeDebounceMs={300}
      >
        <Toolbar />
        <EditableListener />
        <OnUndoCallback />
        <OnRedoCallback />
        <MentionDidCreatedListener />
        <div className='flex min-h-0 flex-row'>
          <Composer.Editable
            autoFocus
            components={{
              BulletListItemBlock,
              CheckboxListItemBlock,
              DividerBlock,
              HeadingBlock,
              LinkNode,
              MentionNode,
              NumberedListItemBlock,
              ParagraphBlock,
              QuoteBlock,
              TextNode,
            }}
            className={cn(
              'selection:text-accent-foreground relative flex min-w-0 flex-1 flex-col px-6 py-2 whitespace-break-spaces selection:bg-cyan-500',
              '**:[[dactylo-blocks]]:flex **:[[dactylo-blocks]]:flex-col **:[[dactylo-blocks]]:gap-2',
              '**:data-[dactylo-discussion-unresolved=true]:bg-amber-200/25',
              '**:data-[dactylo-discussion-unresolved=true]:border-b-amber-200/80',
              '**:data-[dactylo-discussion-unresolved=true]:hover:bg-amber-200/65',
              '**:data-[dactylo-discussion-unresolved=true]:hover:border-b-amber-200',
              '**:data-[dactylo-discussion-unresolved=true]:border-b-2',
              '**:data-[dactylo-discussion-unresolved=true]:transition-colors',
              '**:data-[dactylo-discussion-unresolved=true]:ease-linear',
              '**:data-[dactylo-discussion-unresolved=true]:duration-200',
              'dark:**:data-[dactylo-discussion-unresolved=true]:bg-amber-500/25',
              'dark:**:data-[dactylo-discussion-unresolved=true]:border-b-amber-500/80',
              'dark:**:data-[dactylo-discussion-unresolved=true]:hover:bg-amber-500/65',
              'dark:**:data-[dactylo-discussion-unresolved=true]:hover:border-b-amber-500',
            )}
          >
            <FloatingToolbar />
            <MentionSuggestions />
            <CommandTriggerSuggestions />
            <EmojisTriggerSuggestions />
          </Composer.Editable>
          <DiscussionsSidebar />
        </div>
      </Composer.Root>
    </div>
  )
}
