/**
 * One colour per class, used everywhere a class appears (Plan, Classes, Today).
 *
 * The portal and Canvas give no subject field, only a course name or raw code such as
 * "0277A - 13 APCALCAB A" or "AP Calculus AB". Known subject words map to one of the six
 * class hues; anything else gets a stable hue from its own name, so the same class always
 * looks the same and two unknown classes rarely share a colour. The class name or code is
 * always shown beside the colour, so colour is never the only signal.
 */

export type ClassKey = 'eng' | 'calc' | 'hist' | 'span' | 'chem' | 'pe'

const CLASS_KEYS: ClassKey[] = ['eng', 'calc', 'hist', 'span', 'chem', 'pe']

// Order matters: world languages before English ("Spanish Language"), PE and arts before
// English ("Theater Arts"), and "AP English Language" has no world-language word so it lands on English.
const CLASS_RULES: Array<[ClassKey, RegExp]> = [
  ['span', /SPANISH|FRENCH|GERMAN|LATIN|CHINESE|MANDARIN|JAPANESE|ITALIAN|ARABIC|RUSSIAN|KOREAN|\bASL\b|WORLD LANG/],
  ['pe', /PHYSICAL ED|\bP\.?E\.?\b|HEALTH|ATHLET|FITNESS|WEIGHT TRAIN|BAND\b|ORCHESTRA|CHOIR|MUSIC|THEATER|THEATRE|DRAMA|\bART\b|DANCE|SPORT/],
  ['eng', /\bENG\b|ENGLISH|LANG\b|LANGUAGE|LITERATURE|COMPOSITION|READING|WRITING|RHETORIC|JOURNALISM|SPEECH|DEBATE|\bELA\b/],
  ['hist', /HISTORY|GOVERNMENT|GOVT|\bGOV\b|ECONOMIC|GEOGRAPHY|SOCIAL|CIVICS|PSYCH|SOCIOLOGY|POLITICAL|HUMANIT/],
  ['chem', /CHEM|PHYSICS|BIOLOGY|\bBIO\b|SCIENCE|ANATOMY|ENVIRON|ASTRONOMY|GEOLOG|FORENSIC/],
  ['calc', /MATH|CALC|ALGEBRA|GEOMETRY|TRIG|STAT|FINANCIAL|COMPUTER|CODING|PROGRAMMING|ENGINEERING|QUANTITATIVE/],
]

export function classColorKey(name: string | null | undefined): ClassKey {
  const s = (name ?? '').trim()
  if (!s) return 'pe'
  const n = s.toUpperCase()
  for (const [key, re] of CLASS_RULES) if (re.test(n)) return key
  let h = 0
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0
  return CLASS_KEYS[h % CLASS_KEYS.length]
}
