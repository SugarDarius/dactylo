import type { IDD } from './augmentation'
import type { InlineDiscussion } from './inline-discussions'
import type { Marks } from './marks'
import type { DateToString, WithUnlessArray } from './types'

// --- Base Model Properties ─────────────────────-------------------

/**
 * Properties owned by Dactylo model itself.
 * Those properties purely `internal` and are not exposed outside of Dactylo as:
 *  - `id` and `postKey` are used to identify the node in the document once in memory.
 *    We don't want / need to get them from input or give them to output.
 *  - `parentId` is used to identify the parent of the node in the document.
 *    From a DX standpoint based on the current architecture of Dactylo it's better to use
 *    a `children` array instead.
 */
export type OwnedModelProperties = 'id' | 'posKey' | 'parentId'

/** Properties seeded by developers as input to Dactylo. */
export type InputSeededModelProperties = 'createdAt' | 'updatedAt' | 'metadata'

/**
 * Renames the `__type` property to `type` in the JSON input schema.
 * Some frameworks don't support properties starting with `__` in JSON.
 */
export type RenameInputTypeProp<T> = T extends { readonly __type: infer D }
  ? Omit<T, '__type'> & { readonly type: D }
  : T

/** Optional properties seeded by developer as input to Dactylo. */
export type OptionalInputSeededModelProperties<T> = Omit<
  T,
  Extract<keyof T, InputSeededModelProperties>
> &
  Partial<Pick<T, Extract<keyof T, InputSeededModelProperties>>>

/** Makes `content` property from a model type to its JSON input/output schema. */
export type ToContentJson<T, C> = T extends unknown
  ? 'content' extends keyof T
    ? Omit<T, 'content'> & {
        readonly content: readonly C[]
      }
    : T
  : never

// ---Input Schema -----------────────────────────-------------------

/** Converts a type from Dactylo model {@link InlineNode} or {@link Block} to its JSON input schema. */
export type ToJsonInput<T> = T extends unknown
  ? OptionalInputSeededModelProperties<
      DateToString<Omit<RenameInputTypeProp<T>, OwnedModelProperties>>
    >
  : never

/** Makes `marks` property optional in the JSON input schema. */
export type ToMarksJsonInput<T> = T extends unknown
  ? 'marks' extends keyof T
    ? Omit<T, 'marks'> & { readonly marks?: Partial<Marks> }
    : T
  : never

/**
 * Makes `discussions` property optional in the JSON input schema.
 * And ensures that `data` is seeded in the input if it's defined in the augmented type {@link IDD}.
 */
export type ToDiscussionsJsonInput<T> = T extends unknown
  ? 'discussions' extends keyof T
    ? Omit<T, 'discussions'> &
        WithUnlessArray<
          'discussions',
          OptionalInputSeededModelProperties<
            DateToString<Omit<InlineDiscussion, 'data' | 'resolved'>>
          > & { readonly resolved?: boolean },
          'data',
          IDD
        >
    : T
  : never

// ---Output Schema ----------────────────────────-------------------

/**
 * Converts a type from Dactylo model {@link InlineNode} or {@link Block} to its JSON output schema.
 * Unlike {@link ToJsonInput}, dates, metadata, and marks are required because the in-memory model
 * owns theses properties. Callers persist what the editor owns.
 */
export type ToJsonOutput<T> = T extends unknown
  ? DateToString<Omit<RenameInputTypeProp<T>, OwnedModelProperties>>
  : never

/**
 * Maps `discussions` to its JSON output: required array of {@link InlineDiscussion} with ISO date strings.
 * Unlike {@link ToDiscussionsJsonInput} properties `resolved` and `data` stay required
 * because the in-memory model owns them.
 */
export type ToDiscussionsJsonOutput<T> = T extends unknown
  ? 'discussions' extends keyof T
    ? Omit<T, 'discussions'> & {
        readonly discussions: readonly DateToString<InlineDiscussion>[]
      }
    : T
  : never
