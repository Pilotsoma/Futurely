// The school site (myfuturely.app) scores colleges in the browser, from the GPA
// the student typed in (lib/collegeScore.ts in the Next.js app). This keeps
// that copy in step with the server's formula, so a college shows the same
// score on both sites for the same GPA and SAT.

import { computeLikelihoodScore } from '../collegeScoring'
import { scoreCollege } from '../../../../lib/collegeScore'

const GPAS = [null, 2.0, 2.8, 3.2, 3.5, 3.75, 3.9, 4.0]
const SATS = [null, 800, 1050, 1200, 1350, 1480, 1600]
const COLLEGES = [
  { admissionRate: null, sat25th: 1200, sat75th: 1400 },
  { admissionRate: 0.04, sat25th: 1500, sat75th: 1570 },
  { admissionRate: 0.3, sat25th: 1250, sat75th: 1450 },
  { admissionRate: 0.65, sat25th: 1000, sat75th: 1200 },
  { admissionRate: 0.95, sat25th: null, sat75th: null },
  { admissionRate: 0.5, sat25th: 1200, sat75th: 1200 },
  { admissionRate: 0, sat25th: 900, sat75th: 1100 },
  { admissionRate: 1, sat25th: 900, sat75th: 1100 },
]

describe('lib/collegeScore.ts (browser) matches services/collegeScoring.ts (server)', () => {
  it.each(COLLEGES)('gives the same score and label for every GPA and SAT at %o', college => {
    for (const gpa of GPAS) {
      for (const sat of SATS) {
        const server = computeLikelihoodScore({ studentGPA: gpa, studentSAT: sat, college })
        expect(scoreCollege({ gpa, sat }, college)).toEqual(server)
      }
    }
  })
})
