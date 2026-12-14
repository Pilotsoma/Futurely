import { EVENING_START_HOUR, MORNING_START_HOUR, NIGHT_START_HOUR } from '@/lib/theme'

/**
 * The landing page's light sections (features and the ending) take their blue from the time of day,
 * on the same hours as the dashboard greeting: morning, afternoon, evening, night.
 * Set on <html> as data-lp-daypart; landing.css maps each value to its --day-* tokens.
 */
export type Daypart = 'morning' | 'afternoon' | 'evening' | 'night'

export const DAYPART_ATTR = 'data-lp-daypart'

export function daypartOf(now: Date): Daypart {
  const h = now.getHours()
  if (h >= NIGHT_START_HOUR || h < MORNING_START_HOUR) return 'night'
  if (h >= EVENING_START_HOUR) return 'evening'
  return h < 12 ? 'morning' : 'afternoon'
}

export function applyDaypart(now: Date = new Date()): void {
  document.documentElement.setAttribute(DAYPART_ATTR, daypartOf(now))
}

/** Inlined by page.tsx so the right blue is there on the first paint. Same hours as daypartOf. */
export const DAYPART_SCRIPT =
  `try{var h=new Date().getHours();document.documentElement.setAttribute('${DAYPART_ATTR}',` +
  `(h>=${NIGHT_START_HOUR}||h<${MORNING_START_HOUR})?'night':h>=${EVENING_START_HOUR}?'evening':h<12?'morning':'afternoon')}catch(e){}`
