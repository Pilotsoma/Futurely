// SAT and ACT concordance, from the 2018 ACT/SAT Concordance Tables published
// by ACT and the College Board. Each ACT composite maps to one SAT total, and
// each SAT range maps to one ACT composite. ACT composites below 9 and SAT
// totals below 590 have no row in the tables.

/** ACT composite → SAT total (the tables' single-score column). */
const ACT_TO_SAT: Record<number, number> = {
  36: 1590, 35: 1540, 34: 1500, 33: 1460, 32: 1430, 31: 1400, 30: 1370, 29: 1340,
  28: 1310, 27: 1280, 26: 1240, 25: 1210, 24: 1180, 23: 1140, 22: 1110, 21: 1080,
  20: 1040, 19: 1010, 18: 970, 17: 930, 16: 890, 15: 850, 14: 800, 13: 760,
  12: 710, 11: 670, 10: 630, 9: 590,
}

/** Lowest SAT total of each ACT composite's range, highest composite first. */
const SAT_FLOORS: Array<[satFloor: number, act: number]> = [
  [1570, 36], [1530, 35], [1490, 34], [1450, 33], [1420, 32], [1390, 31], [1360, 30], [1330, 29],
  [1300, 28], [1260, 27], [1230, 26], [1200, 25], [1160, 24], [1130, 23], [1100, 22], [1060, 21],
  [1030, 20], [990, 19], [960, 18], [920, 17], [880, 16], [830, 15], [780, 14], [730, 13],
  [690, 12], [650, 11], [620, 10], [590, 9],
]

export const SAT_MIN = 400
export const SAT_MAX = 1600
export const ACT_MIN = 1
export const ACT_MAX = 36

/** The SAT total that matches an ACT composite, or null below the table. */
export function actToSat(act: number): number | null {
  return ACT_TO_SAT[Math.round(act)] ?? null
}

/** The ACT composite that matches an SAT total, or null below the table. */
export function satToAct(sat: number): number | null {
  return SAT_FLOORS.find(([floor]) => sat >= floor)?.[1] ?? null
}
