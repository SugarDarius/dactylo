/**
 * Brand type
 *
 * @example
 * ```ts
 * type BlockId = Brand<`blk_${string}`, 'BlockId'>
 * const blockId: BlockId = 'blk_1234567890'
 * ```
 */
declare const brand: unique symbol
export type Brand<T, TBrand extends string> = T & { [brand]: TBrand }

/**
 * Allow for an operation to return either
 * a value or a promise of a value.
 */
export type Awaitable<T> = T | PromiseLike<T>

/**
 * Forces TypeScript to "evaluate" named helper types, making API signatures
 * clearer in IDEs.
 *
 * @see https://effectivetypescript.com/2022/02/25/gentips-4-display/
 */
type Resolve<T> = T extends (...args: unknown[]) => unknown
  ? T
  : { [K in keyof T]: T[K] }

// oxlint-disable-next-line typescript/no-explicit-any
type DistributiveRelax<T, Ks extends string | number | symbol> = T extends any
  ? Resolve<
      { [K in keyof T]: T[K] } & Partial<Record<Exclude<Ks, keyof T>, never>>
    >
  : never

/**
 * Relaxes a discriminated union type definition, by explicitly adding
 * properties defined in any other member as optional `never`.
 *
 * This makes accessing the members much more relaxed in TypeScript.
 *
 * Thanks to https://github.com/nvie/decoders/blob/main/src/lib/Relax.ts
 * for the original implementation of the `Relax` type 👇🏻
 */
// oxlint-disable-next-line typescript/no-explicit-any
export type Relax<T> = DistributiveRelax<T, T extends any ? keyof T : never>

/**
 * Enables autocompletion for a union type, while keeping the ability to use any string
 * or type of `T`
 */
export type Autocomplete<U extends T, T = string> =
  | U
  | (T & Record<never, never>)

/** Omits the keys `K` from each member of the union `T`, keeping it discriminated. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never

/** Returns a type with the keys of `K` and `ExtraKey` merged, unless `M` is empty. */
export type WithUnless<K extends string, Inner, ExtraKey extends string, M> =
  Record<string, never> extends M
    ? Readonly<
        Partial<Record<K, Inner & Readonly<Partial<Record<ExtraKey, M>>>>>
      >
    : Readonly<Required<Record<K, Inner & Readonly<Record<ExtraKey, M>>>>>

/** Returns an array type with the keys of `K` and `ExtraKey` merged, unless `M` is empty. */
export type WithUnlessArray<
  K extends string,
  Inner,
  ExtraKey extends string,
  M,
> = Readonly<
  Partial<
    Record<
      K,
      readonly (Inner &
        (Record<string, never> extends M
          ? Readonly<Partial<Record<ExtraKey, M>>>
          : Readonly<Record<ExtraKey, M>>))[]
    >
  >
>

/** Makes a tuple optional when `{}` is assignable to `V`. */
export type OptionalTuple<T extends unknown[]> = { [K in keyof T]?: T[K] }

/** Makes a constructor rest tuple optional when `{}` is assignable to `V`. */
export type OptionalTupleUnless<T extends unknown[], V> =
  Record<string, never> extends V ? OptionalTuple<T> : T

/** Any JSON valid primitive value. */
export type JsonPrimitive = string | number | boolean | null

/** Any JSON valid object value. */
export type JsonObject = { [Key in string]: JsonValue | undefined }

/** Any JSON valid array value. */
export type JsonArray = JsonValue[] | readonly JsonValue[]

/** Any JSON valid value. */
export type JsonValue = JsonPrimitive | JsonObject | JsonArray

/** Converts all dates in a type to strings in ISO format. */
export type DateToString<T> = {
  [P in keyof T]: T[P] extends Date
    ? string
    : T[P] extends Date | null
      ? string | null
      : T[P] extends Date | undefined
        ? string | undefined
        : T[P]
}

/** Metadata type to store custom data */
export type Metadata = Record<
  string,
  string | number | boolean | null | undefined
>

/** A function that cancels an operation. */
export type CancelCallback = () => void
