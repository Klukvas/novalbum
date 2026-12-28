import type { Entry } from './uploader'

/** Failures that a second try of the same file can fix. Others need another file or a change on the album. */
export const RETRYABLE = ['interrupted', 'offline', 'server_error', 'upload_restart', 'size_mismatch', 'rate_limited', 'unreadable', 'hash_failed']
/** Failed files listed before "show more". */
export const SHOWN = 5

/** The failed files of one upload, and those of them worth a retry. */
export function summarize<E extends Pick<Entry, 'state' | 'error'>>(entries: readonly E[]) {
  const failed = entries.filter((e) => e.state === 'failed')
  return { failed, retryable: failed.filter((e) => RETRYABLE.includes(e.error!)) }
}

/** The first SHOWN failures, or all of them once the guest asked for the rest. */
export const shown = <T,>(failed: readonly T[], all: boolean) => (all ? failed : failed.slice(0, SHOWN))
