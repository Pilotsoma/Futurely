import { prisma } from '../../lib/prisma'
import { getPortalData } from '../../lib/studentContext'

export interface RoadmapCore {
  gradeLevel: number
  graduationYear: number | null
  creditsCompleted: number
  creditsRequired: number
  creditsByCategory: Record<string, number>
  weightedGpa: number
  unweightedGpa: number
  futureDecision: string | null
  /**
   * Real HAC-synced course subject names for this student, stripped of any
   * grade or percentage information. Compliance requirement: no numeric grade
   * or letter grade may appear in any entry (see COMPLIANCE.md). Populated
   * from getPortalData().courseList; empty array when no portal sync exists.
   * Consumed by ai-engineer's roadmapInsights prompt (Phase 2).
   */
  courseSubjects: string[]
}

// Texas state course codes (TSDS service IDs), as HAC shows them in front of a
// transcript course: "03100500 - 1 — ALG 1". The 3rd and 4th digits name the
// subject. The 1st character marks the kind of course (0 regular, A for AP,
// I for IB), so it is ignored. Codes not listed here (computer science,
// psychology, research, career and local courses) are electives.
const TX_SUBJECT: Record<string, string> = {
  '22': 'English',
  '10': 'Math',
  '01': 'Science', '02': 'Science', '03': 'Science', '04': 'Science', '05': 'Science', '06': 'Science',
  '31': 'Social Studies', '32': 'Social Studies', '33': 'Social Studies', '34': 'Social Studies', '37': 'Social Studies',
  '40': 'Language', '41': 'Language', '42': 'Language', '43': 'Language', '44': 'Language',
  '45': 'Language', '46': 'Language', '47': 'Language', '48': 'Language', '49': 'Language',
  '15': 'Fine Arts', '25': 'Fine Arts', '50': 'Fine Arts', '83': 'Fine Arts',
  '81': 'PE / Health', '82': 'PE / Health',
}

// Course names, as written out or as HAC shortens them ("ALG 2", "W GEO", "TH1TECH").
// Languages first: a language course's name says which language, and nothing else does.
const CATEGORY_PATTERNS: Array<{ pattern: RegExp; category: string }> = [
  { pattern: /spanish|\bspan\b|french|\bfren\b|german|\bgerm\b|latin|chinese|\bchin\b|mandarin|japanese|\bjapn?\b|korean|arabic|hindi|urdu|tamil|telugu|vietnamese|italian|russian|portuguese|hebrew|sign lang|\basl\b/, category: 'Language' },
  { pattern: /english|\beng\b|literature|composition|writing|oral interp|reading/, category: 'English' },
  { pattern: /math|calculus|\bcalc|geometry|\bgeom|algebra|\balg\b|statistics|\bstats?\b|precal|pre-cal|trig|quantitative|reasoning/, category: 'Math' },
  { pattern: /biology|\bbio\b|chemistry|\bchem\b|physics|\bphys\b|science|\bsci\b|anatomy|\bipc\b|astronomy|forensic|environmental|earth/, category: 'Science' },
  { pattern: /history|\bhist|government|\bgovt?\b|economics|\becon\b|geography|\bgeo\b|civics/, category: 'Social Studies' },
  { pattern: /\bart\b|\bart\s|music|\bband\b|choir|orchestra|theat|\bth\d|drama|dance|photography|ceramic|drawing|painting|floral|fine art/, category: 'Fine Arts' },
  { pattern: /\bpe\b|physical|health|\bhlth|athletic|tennis|swimming|\bgym\b/, category: 'PE / Health' },
]

/** The subject a transcript course counts toward: by its Texas state course code, else by its name. */
export function categorize(name: string): string {
  const n = name.toLowerCase().trim()
  // The code is the first word: 8 characters, 0 or a letter then 3 for a high school course (career courses start 13 and are electives).
  const code = n.match(/^([0a-z])3(\d{2})\d{4}\b/)
  const desc = n.includes(' — ') ? n.slice(n.lastIndexOf(' — ') + 3) : n
  if (CATEGORY_PATTERNS[0].pattern.test(desc)) return 'Language'
  if (code) return TX_SUBJECT[code[2]] ?? 'Electives'
  for (const { pattern, category } of CATEGORY_PATTERNS) {
    if (pattern.test(desc)) return category
  }
  return 'Electives'
}

export function deriveGradeLevel(graduationYear: number | null, stored: number | null): number {
  if (graduationYear !== null) {
    const now = new Date()
    const effectiveYear = now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear()
    const derived = 12 - (graduationYear - effectiveYear)
    if (derived >= 9 && derived <= 12) return derived
  }
  return stored ?? 9
}

export const CREDITS_REQUIRED = 26

export async function gatherRoadmapCore(userId: number): Promise<RoadmapCore> {
  // Fetch profile, credit-bearing course records, and live HAC-synced portal
  // data in parallel. portalData may be null if the student has not completed
  // an HAC sync yet — the null case is handled explicitly below.
  const [profile, courses, portalData] = await Promise.all([
    prisma.profile.findUnique({ where: { userId } }),
    prisma.course.findMany({
      where: { userId },
      include: { grades: { where: { gradingPeriod: 'CURRENT' }, take: 1 } },
    }),
    getPortalData(userId),
  ])

  const creditsByCategory: Record<string, number> = {
    English: 0, Math: 0, Science: 0, 'Social Studies': 0,
    Language: 0, 'Fine Arts': 0, 'PE / Health': 0, Electives: 0,
  }

  // Prefer the real HAC transcript's credit history over the separate
  // Course/Grade tables, which aren't populated by the current HAC sync flow
  // and were the reason graduation progress showed 0% / "connect your school
  // account" even for students with a fully synced transcript. Only fall back
  // to the Course table when no HAC sync exists yet.
  let creditsCompleted = 0
  if (portalData && portalData.courseCredits.length > 0) {
    for (const c of portalData.courseCredits) {
      if (c.passed) {
        creditsCompleted += c.credits
        const cat = categorize(c.name)
        creditsByCategory[cat] = (creditsByCategory[cat] ?? 0) + c.credits
      }
    }
  } else {
    for (const c of courses) {
      const grade = c.grades[0]
      const passed = grade !== undefined && grade.letterGrade !== 'F'
      if (passed) {
        creditsCompleted += c.creditHours
        const cat = categorize(c.name)
        creditsByCategory[cat] = (creditsByCategory[cat] ?? 0) + c.creditHours
      }
    }
  }

  // GPA: prefer live HAC-synced values from the portal cache; fall back to the
  // Profile table values when no sync has run yet. Mirrors the pattern used in
  // ai.ts handlePersonalizedChat so both features draw from the same source.
  const weightedGpa = portalData?.weightedGpa ?? profile?.weightedGpa ?? 0
  const unweightedGpa = portalData?.unweightedGpa ?? profile?.unweightedGpa ?? 0

  // courseSubjects: real course names from the HAC-synced portal, stripped of
  // grade information. getPortalData() returns entries in the format
  // "<course name>: <grade>" (e.g. "AP Chemistry: A (94%)"). We keep only the
  // text before the first colon to ensure no letter grade, numeric average, or
  // percentage value ever appears in this field, including the edge case where
  // a course name itself contains a colon (stripping from the first colon still
  // guarantees grade isolation — course-name fidelity is not a compliance risk).
  // When portalData is null (no sync yet) this field is an empty array, which
  // the ai-engineer's prompt layer must treat as "no course data available".
  const courseSubjects: string[] = (portalData?.courseList ?? [])
    .map((entry) => {
      const colonIndex = entry.indexOf(':')
      return colonIndex !== -1 ? entry.slice(0, colonIndex).trim() : entry.trim()
    })
    .filter((name) => name.length > 0)

  return {
    gradeLevel: deriveGradeLevel(profile?.graduationYear ?? null, profile?.gradeLevel ?? null),
    graduationYear: profile?.graduationYear ?? null,
    creditsCompleted,
    creditsRequired: CREDITS_REQUIRED,
    creditsByCategory,
    weightedGpa,
    unweightedGpa,
    futureDecision: profile?.futureDecision ?? null,
    courseSubjects,
  }
}
