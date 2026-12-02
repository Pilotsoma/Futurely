// Small helpers shared by the My Future tabs (Roadmap and Colleges).

export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const ORD: Record<number, string> = { 9: '9th', 10: '10th', 11: '11th', 12: '12th' }
// Same stage names the Throughline band uses (components/v7/Throughline.tsx).
export const STAGE: Record<number, string> = { 9: 'Explore', 10: 'Challenge', 11: 'Build your list', 12: 'Apply' }

/** "Dec 11" */
export function fmtShort(d: Date): string {
  return `${MON[d.getMonth()]} ${d.getDate()}`
}

/** Credits and similar: whole numbers stay whole, halves keep one decimal. */
export function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10)
}

/** GPA with two decimals, or null when there is nothing real to show. */
export function fmtGpa(n: number | null | undefined): string | null {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n.toFixed(2) : null
}

/**
 * UI copy never carries em or en dashes. Backend and AI text can, so swap them
 * for plain punctuation at display time.
 */
const EM = String.fromCharCode(0x2014)
const EN = String.fromCharCode(0x2013)
const NUM_RANGE = new RegExp(`(\\d)\\s*${EN}\\s*(\\d)`, 'g')
const ANY_DASH = new RegExp(`\\s*[${EM}${EN}]\\s*`, 'g')

export function noDash(text: string): string {
  return text.replace(NUM_RANGE, '$1 to $2').replace(ANY_DASH, ', ')
}

/** "just now", "5h ago", "3d ago" */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return 'recently'
  const hours = Math.floor((now.getTime() - t) / 3_600_000)
  if (hours < 1) return 'just now'
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}
