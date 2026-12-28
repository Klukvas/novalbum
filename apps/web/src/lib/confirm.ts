/** How long a button that just appeared or changed under the pointer ignores presses, so a double click cannot confirm. */
export const CONFIRM_DELAY = 700

/** A press on a confirm-in-place button: the first arms it, a press within CONFIRM_DELAY of the last one waits, a later one acts. */
export function confirmStep(armedAt: number | null, now: number): 'arm' | 'wait' | 'fire' {
  if (armedAt === null) return 'arm'
  return now - armedAt < CONFIRM_DELAY ? 'wait' : 'fire'
}
