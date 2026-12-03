/**
 * F12/F13 GPA spot-check WITHOUT real student data (the real HAC link was blocked in this run).
 *
 * The app has four separate GPA implementations. We feed the same FABRICATED transcript to each and
 * record inputs/outputs for REPORT.md section 5:
 *   A. backend/src/lib/gpa.ts calculateGpa      (GET /grades, counselor views, AI agent tools)  [protected: read-only]
 *   B. backend/src/routes/students.ts computeGpa (GET /students/me -> dashboard)
 *   C. web what-if page + mobile constants/gradeScale.ts (client simulator, "Katy ISD scale")
 *   D. gradesRouter /integrations/grades/gpa  (HAC transcript GPA; needs a live HAC session -> not testable here)
 * App code is only imported or called, never modified. Seeded rows live in the local QA DB under a qa+ account.
 */
import { test, expect } from '@playwright/test'
import { call, sqlWrite, evidence } from '../lib/api'
import { createStudent } from '../lib/accounts'
import { calculateGpa } from '../../backend/src/lib/gpa'
import { gradePoints, averageToLetter, CourseLevel } from '../../nextstep-mobile/src/constants/gradeScale'

// Fabricated transcript. `dbType` is what the Course.courseType column would hold; `simLevel` is the simulator level.
const TRANSCRIPT = [
  { name: 'AP Calculus BC', pct: 95, letter: 'A', credits: 1.0, dbType: 'AP', simLevel: 'AP' as CourseLevel },
  { name: 'KAP English 10', pct: 92, letter: 'A', credits: 1.0, dbType: 'HONORS', simLevel: 'KAP' as CourseLevel },
  { name: 'Chemistry', pct: 85, letter: 'B', credits: 1.0, dbType: 'STANDARD', simLevel: 'Regular' as CourseLevel },
  { name: 'Dual Credit Government', pct: 88, letter: 'B', credits: 0.5, dbType: 'DUAL_CREDIT', simLevel: 'Dual Credit' as CourseLevel },
  { name: 'Spanish III', pct: 75, letter: 'C', credits: 1.0, dbType: 'STANDARD', simLevel: 'Regular' as CourseLevel },
  { name: 'Athletics', pct: 98, letter: 'A', credits: 0.5, dbType: 'STANDARD', simLevel: 'Regular' as CourseLevel },
]

function simulatorGpa(type: 'weighted' | 'unweighted') {
  // mirrors GpaSimulatorScreen.tsx:63 (equal weight per course, credits ignored)
  const total = TRANSCRIPT.reduce((s, c) => s + gradePoints(c.pct, c.simLevel, type), 0)
  return Math.round((total / TRANSCRIPT.length) * 1000) / 1000
}

test.describe('GPA consistency (fabricated transcript)', () => {
  test('same transcript, every implementation: record and compare', async () => {
    const s = await createStudent('gpa-consistency', 'api')
    for (const [i, c] of TRANSCRIPT.entries()) {
      const courseId = sqlWrite<{ id: number }>(
        `INSERT INTO "Course" ("userId", name, teacher, period, semester, "courseType", "creditHours", "updatedAt")
         VALUES (${s.id}, :'p0', 'QA Teacher', ${i + 1}, 'FALL', :'p1', ${c.credits}, now()) RETURNING id`, [c.name, c.dbType])[0].id
      sqlWrite(`INSERT INTO "Grade" ("courseId", "userId", "letterGrade", percentage, "gradingPeriod", "updatedAt") VALUES (${courseId}, ${s.id}, :'p0', ${c.pct}, 'CURRENT', now()) RETURNING id`, [c.letter])
    }
    const libA = calculateGpa(TRANSCRIPT.map(c => ({ letterGrade: c.letter, creditHours: c.credits, courseType: c.dbType })))
    const apiGrades = await call('GET', '/grades', { token: s.token })
    await call('PATCH', '/students/me/profile', { token: s.token, body: { futureDecision: 'QA GPA check' } }) // profile row needed for GPA fields
    const apiMe = await call('GET', '/students/me', { token: s.token })
    const me = apiMe.body?.data ?? {}
    const meGpa = { weighted: me.profile?.weightedGpa ?? null, unweighted: me.profile?.unweightedGpa ?? null, note: 'students.ts computeGpa: equal weight per course, ignores creditHours, bonus +1.0 AP/IB, +0.5 HONORS/DUAL, cap 5.0; only returned when a profile exists' }
    const sim = { weighted: simulatorGpa('weighted'), unweighted: simulatorGpa('unweighted') }
    const hacGpa = await call('GET', '/integrations/grades/gpa', { token: s.token })

    const result = {
      transcript: TRANSCRIPT.map(c => ({ course: c.name, pct: c.pct, letter: c.letter, simLetter: averageToLetter(c.pct), credits: c.credits, dbType: c.dbType, simLevel: c.simLevel })),
      A_lib_gpa_calculateGpa: libA,
      A_via_GET_grades: apiGrades.body?.data?.gpa ?? { status: apiGrades.status },
      B_students_me_computeGpa: meGpa,
      C_simulator_web_and_mobile: sim,
      D_hac_transcript_gpa: { status: hacGpa.status, note: 'needs a live HAC session; not testable in this run' },
      perCourseWeightedPoints: TRANSCRIPT.map(c => ({
        course: c.name,
        lib: calculateGpa([{ letterGrade: c.letter, creditHours: 1, courseType: c.dbType }])?.weighted,
        simulator: gradePoints(c.pct, c.simLevel, 'weighted'),
      })),
    }
    evidence('gpa-consistency', result)

    // Hard checks: every value is a real GPA
    for (const v of [libA?.weighted, libA?.unweighted, sim.weighted, sim.unweighted]) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(5)
    }
    expect(apiGrades.status).toBe(200)
    expect(apiGrades.body.data.gpa).toEqual(libA)
    // Consistency: the same student should see the same weighted GPA everywhere (soft = logged as bug, run continues)
    expect.soft(meGpa.weighted, 'dashboard (students/me) vs GET /grades weighted GPA').toBe(libA?.weighted)
    expect.soft(sim.weighted, 'what-if simulator vs GET /grades weighted GPA').toBe(libA?.weighted)
    expect.soft(result.perCourseWeightedPoints.find(p => p.course.startsWith('KAP'))?.lib, 'KAP/Honors A: lib gives 4.5, Katy ISD scale (simulator) gives 5.0').toBe(5)
  })

  test('lib/gpa.ts calculateGpa with impossible / malformed inputs', async () => {
    const cases: Record<string, unknown> = {
      empty: calculateGpa([]),
      negativeCredits_gpaAbove5: calculateGpa([{ letterGrade: 'A', creditHours: 2, courseType: 'AP' }, { letterGrade: 'F', creditHours: -1, courseType: 'STANDARD' }]),
      zeroCredits: calculateGpa([{ letterGrade: 'A', creditHours: 0, courseType: 'AP' }]),
      numericGrade_95_ignored: calculateGpa([{ letterGrade: '95', creditHours: 1, courseType: 'AP' }]),
      lowercase_a_ignored: calculateGpa([{ letterGrade: 'a', creditHours: 1, courseType: 'AP' }, { letterGrade: 'C', creditHours: 1, courseType: 'STANDARD' }]),
      whitespace_A_ignored: calculateGpa([{ letterGrade: 'A ', creditHours: 1, courseType: 'AP' }, { letterGrade: 'C', creditHours: 1, courseType: 'STANDARD' }]),
      lowercase_ap_type_treated_as_standard: calculateGpa([{ letterGrade: 'A', creditHours: 1, courseType: 'ap' }]),
      KAP_type_treated_as_standard: calculateGpa([{ letterGrade: 'A', creditHours: 1, courseType: 'KAP' }]),
      NaN_credits: calculateGpa([{ letterGrade: 'A', creditHours: NaN, courseType: 'AP' }]),
    }
    evidence('gpa-edge-cases', cases)
    const impossible = Object.entries(cases).filter(([, v]) => {
      const r = v as { weighted?: number; unweighted?: number } | null
      return r !== null && (!(Number.isFinite(r.weighted)) || r.weighted! > 5 || r.weighted! < 0 || r.unweighted! > 4 || r.unweighted! < 0)
    }).map(([k]) => k)
    expect.soft(impossible, `impossible GPA outputs: ${impossible.join(', ')}`).toEqual([])
  })
})
