import { Editor } from '~/components/dactylo/editor'

export default async function Page({
  params,
}: {
  params: Promise<{ pageId: string }>
}) {
  const { pageId } = await params

  return (
    <div className='relative flex w-full flex-col items-center gap-4 px-6 py-8'>
      <h1 className='text-2xl font-bold tracking-wide'>
        ⋅ Next.js Dactylo kitchen sink - Page {pageId} ⋅
      </h1>
      <Editor
        initialContent={{
          blocks: [
            {
              content: [
                {
                  text: `Welcome to Page ${pageId}`,
                  type: 'text',
                },
              ],
              level: 1,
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
        }}
      />
    </div>
  )
}
