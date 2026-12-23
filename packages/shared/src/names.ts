/** Longest line decides the size, so long names shrink instead of overflowing. 0.56em is a safe display average. */
export const fitNames = (a: string, b: string | null, available: number, max: number) =>
  Math.max(26, Math.min(max, Math.floor(available / (Math.max(a.length, b ? b.length + 2 : 0, 1) * 0.56))))
