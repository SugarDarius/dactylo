'use client'

import { MarkdownClient } from '@comark/react'
import type { ResolveMentionsTextCallback } from '@sugardarius/dactylo'
import { useExport } from '@sugardarius/dactylo/react'
import { Copy, FileText } from 'lucide-react'
import { useState } from 'react'

import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog'
import { toast } from '~/components/ui/toast'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '~/components/ui/tooltip'
import { cn } from '~/lib/utils'

const previewClassName = cn(
  'max-h-[60vh] overflow-auto text-sm',
  '[&_a]:underline',
  '[&_blockquote]:text-muted-foreground [&_blockquote]:border-l-2 [&_blockquote]:pl-3',
  '[&_code]:bg-muted [&_code]:rounded [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs',
  '[&_h1]:mt-4 [&_h1]:text-2xl [&_h1]:font-semibold',
  '[&_h2]:mt-4 [&_h2]:text-xl [&_h2]:font-semibold',
  '[&_h3]:mt-3 [&_h3]:text-lg [&_h3]:font-semibold',
  '[&_hr]:my-4',
  '[&_ol]:list-decimal [&_ol]:pl-5',
  '[&_p]:my-2',
  '[&_ul]:list-disc [&_ul]:pl-5',
)

export function MarkdownExportButton({
  resolveMentionsText,
}: {
  resolveMentionsText?: ResolveMentionsTextCallback
}) {
  const { toMarkdown } = useExport()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'preview' | 'source'>('source')
  const [markdown, setMarkdown] = useState('')

  const openDialog = () => {
    setOpen(true)
    setView('source')
    setMarkdown(toMarkdown({ resolveMentionsText }))
  }

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdown)
      toast.add({
        title: 'Copied markdown.',
        type: 'success',
      })
    } catch {
      toast.add({
        title: 'Could not copy markdown.',
        type: 'error',
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant='ghost'
              size='icon'
              aria-label='Preview markdown'
              onClick={openDialog}
            >
              <FileText className='size-3.5' />
            </Button>
          }
        />
        <TooltipContent>Preview markdown</TooltipContent>
      </Tooltip>
      <DialogContent className='sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>Markdown</DialogTitle>
          <DialogDescription>
            Preview the document as CommonMark, or copy the raw source.
          </DialogDescription>
        </DialogHeader>
        <div className='flex items-center gap-1'>
          <Button
            size='sm'
            variant={view === 'source' ? 'secondary' : 'ghost'}
            onClick={() => setView('source')}
          >
            Source
          </Button>
          <Button
            size='sm'
            variant={view === 'preview' ? 'secondary' : 'ghost'}
            onClick={() => setView('preview')}
          >
            Preview
          </Button>
        </div>
        {view === 'preview' ? (
          markdown.length === 0 ? (
            <p className='text-muted-foreground max-h-[60vh] text-sm'>
              Empty document
            </p>
          ) : (
            <MarkdownClient className={previewClassName} value={markdown} />
          )
        ) : (
          <pre className='bg-muted max-h-[60vh] overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap'>
            {markdown.length === 0 ? 'Empty document' : markdown}
          </pre>
        )}
        <DialogFooter showCloseButton>
          <Button variant='outline' onClick={copyMarkdown}>
            <Copy className='size-3.5' />
            Copy
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
