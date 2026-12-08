declare global {
  interface DactyloTypes {
    ParagraphBlockMetadata: {
      fontSize: `${string}px`
    }

    TextNodeMetadata: {
      fontColor?: 'red' | 'orange' | 'green' | 'blue' | 'purple' | 'pink'
    }

    MentionNodeEntityData: {
      email: string
      fullName: string
      role: string
    }

    InlineDiscussionData: {
      pending: boolean
      authorId: string
    }
  }
}

// oxlint-disable-next-line unicorn/require-module-specifiers
export {}
