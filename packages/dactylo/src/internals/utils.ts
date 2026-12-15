import { PLAIN_TEXT_LINK_PATTERN } from './constants'
import type { JsonObject, JsonValue } from './types'

/**
 * Utility function to assert that a value is never
 * that can be used in a switch statement with TypeScript.
 */
export function assertNever(value: never, opts: { hint?: string } = {}): never {
  let message = `\nUnexpected value: ${JSON.stringify(value)}`
  if (opts.hint) {
    message += `\nHint: ${opts.hint}`
  }

  throw new Error(message)
}

/** A no-op function. */
// oxlint-disable-next-line no-empty-function
export function noop(): void {}

/** A function that returns a false value. */
export function negate(): false {
  return false
}

/** A function that returns a null value. */
export function nullish(): null {
  return null
}

/** A function that returns an empty array. */
export function emptyArray<T>(): T[] {
  return []
}

/** Clamps `value` to the range `[min, max]` (inclusive). */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

/** Linearly interpolates between `a` and `b` by `t` (0-1). */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Ensures a number is non-negative. */
export function nonNegativeNumber(value: number): number {
  return Math.max(0, value)
}

/** Checks whether DOM is available. */
export function canUseDOM(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof document !== 'undefined' &&
    document.createElement !== undefined
  )
}

/** Checks whether the current browser is a WebKit browser.  */
export function isWebkit(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    /AppleWebKit(?!.*Chrome)/iu.test(navigator.userAgent)
  )
}

/**
 * Checks whether the current browser is a WebKit editing engine.
 *
 * Blink reports `'chrome' in window` and also supports `-webkit-*`.
 * Safari / iOS WebKit do not.
 */
export function isWebKitEditingEngine(): boolean {
  return (
    isWebkit() &&
    typeof CSS !== 'undefined' &&
    CSS.supports('-webkit-touch-callout', 'none') &&
    !('chrome' in globalThis)
  )
}

/** Normalizes a URL to a full URL. */
export function normalizeUrl(url: string): string {
  const trimmed = url.trim()
  if (PLAIN_TEXT_LINK_PATTERN.test(trimmed)) {
    return trimmed
  }

  return `https://${trimmed}`
}

/**
 * Checks whether a value is a plain object.
 * Implementation taken from the amazing `decoders` lib.
 * 👉🏻 https://github.com/nvie/decoders/blob/7d17576a1dcf378e14fb7d3de429bd7d44a313cb/src/lib/utils.ts#L66
 */
export function isPlainObject(blob: unknown): blob is Record<string, unknown> {
  return (
    blob !== null &&
    typeof blob === 'object' &&
    Object.prototype.toString.call(blob) === '[object Object]'
  )
}

/** Checks whether a value is a JSON value. */
export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null) {
    return true
  }

  switch (typeof value) {
    case 'string':
    case 'boolean':
    case 'number': {
      return true
    }
    default: {
      break
    }
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue)
  }

  if (!isPlainObject(value)) {
    return false
  }

  for (const nested of Object.values(value)) {
    if (nested !== undefined && !isJsonValue(nested)) {
      return false
    }
  }

  return true
}

/** Checks whether a value is a JSON object. */
export function isJsonObject(value: unknown): value is JsonObject {
  return isPlainObject(value) && isJsonValue(value)
}

/** Omits the given keys from an object. */
export function omit<T extends object, K extends keyof T>(
  obj: T,
  keys: K[],
): Omit<T, K> {
  return Object.fromEntries(
    Object.entries(obj).filter(([key]) => !keys.includes(key as K)),
  ) as Omit<T, K>
}

/** Checks whether a value is a promise. */
export function isPromise<T>(
  value: unknown,
): value is Promise<T> | PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    typeof (value as any).then === 'function'
  )
}

/** Converts a `Date` to an ISO-8601 string. */
export function dateToIsoString(value: Date): string {
  return value.toISOString()
}

/** Converts a `Date` to an ISO-8601 string or `null`. */
export function dateToIsoStringOrNull(value: Date | null): string | null {
  return value === null ? null : dateToIsoString(value)
}
