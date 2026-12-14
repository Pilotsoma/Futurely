// College admission likelihood, worked out in the browser for the school site
// (myfuturely.app). There, the GPA is the one the student typed in (kept on
// their device, see lib/myGpa.ts), so the server, which only knows the school
// portal's GPA, cannot score it.
//
// Keep this in step with backend/src/services/collegeScoring.ts: same
// formula, constants and labels, so a college shows the same score on both
// sites for the same GPA and SAT.

const ADMISSION_RATE_MIN = 0.01
const ADMISSION_RATE_MAX = 0.99
const SAT_COEFFICIENT = 0.8
const GPA_COEFFICIENT = 0.5
/** Unweighted GPA is z-scored against the national applicant pool. */
const GPA_POPULATION_MEAN = 3.5
const GPA_POPULATION_SD = 0.4
const SCORE_MIN = 1
const SCORE_MAX = 98
const LABEL_LIKELY_THRESHOLD = 75
const LABEL_POSSIBLE_THRESHOLD = 50
const LABEL_REACH_THRESHOLD = 25

export type ScoreLabel = 'Likely' | 'Possible' | 'Reach' | 'Far Reach'

export interface CollegeNumbers {
  admissionRate: number | null
  sat25th: number | null
  sat75th: number | null
}

export interface StudentNumbers {
  /** Unweighted, 4.0 scale. */
  gpa: number | null
  sat: number | null
}

export interface CollegeScore {
  score: number | null
  label: ScoreLabel | null
}

function labelFor(score: number): ScoreLabel {
  if (score >= LABEL_LIKELY_THRESHOLD) return 'Likely'
  if (score >= LABEL_POSSIBLE_THRESHOLD) return 'Possible'
  if (score >= LABEL_REACH_THRESHOLD) return 'Reach'
  return 'Far Reach'
}

/**
 * Score out of 100 (1 to 98) and its label. Null when the college has no
 * admission rate, or when neither the GPA nor the SAT can be used.
 */
export function scoreCollege(student: StudentNumbers, college: CollegeNumbers): CollegeScore {
  if (college.admissionRate === null) return { score: null, label: null }

  const rate = Math.max(ADMISSION_RATE_MIN, Math.min(ADMISSION_RATE_MAX, college.admissionRate))
  const intercept = Math.log(rate / (1 - rate))

  let satTerm = 0
  let hasSat = false
  if (college.sat25th !== null && college.sat75th !== null && student.sat !== null) {
    const mid = (college.sat25th + college.sat75th) / 2
    const halfIqr = (college.sat75th - college.sat25th) / 2
    if (halfIqr > 0) {
      satTerm = SAT_COEFFICIENT * ((student.sat - mid) / halfIqr)
      hasSat = true
    }
  }

  let gpaTerm = 0
  let hasGpa = false
  if (student.gpa !== null) {
    gpaTerm = GPA_COEFFICIENT * ((student.gpa - GPA_POPULATION_MEAN) / GPA_POPULATION_SD)
    hasGpa = true
  }

  if (!hasSat && !hasGpa) return { score: null, label: null }

  const probability = 1 / (1 + Math.exp(-(intercept + satTerm + gpaTerm)))
  const score = Math.min(SCORE_MAX, Math.max(SCORE_MIN, Math.round(probability * 100)))
  return { score, label: labelFor(score) }
}
