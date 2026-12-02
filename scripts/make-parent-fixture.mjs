// Builds scripts/ui-fixtures/parent.json from the student and portal fixtures,
// so the parent pages can be viewed against the mock API. Run: node scripts/make-parent-fixture.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui-fixtures')
const read = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
const me = read('student.json')['GET /api/students/me']
const grades = read('portal.json')['GET /api/integrations/grades/current'].grades

const classes = grades.map(g => ({
  name: g.name, teacher: g.teacher, period: g.period, average: String(g.average),
  scores: g.assignments.map(a => ({ name: a.name, category: a.category, dateDue: a.dateDue, score: a.score, totalPoints: a.totalPoints })),
}))
const hacGrades = { classes, availablePeriods: ['1', '2', '(All)'], currentPeriod: '2' }
const pending = me.assignments.filter(a => !a.completed).length

const out = {
  'GET /api/parent/students': [
    {
      id: 1, name: me.name, email: me.email,
      gradeLevel: me.profile?.gradeLevel ?? 12, graduationYear: me.profile?.graduationYear ?? 2027,
      weightedGpa: me.profile?.weightedGpa ?? 3.82, unweightedGpa: me.profile?.unweightedGpa ?? 3.55,
      pendingAssignments: pending, totalCourses: grades.length,
      courses: grades.map(g => ({ name: g.name, letterGrade: g.letterGrade, percentage: g.average })),
    },
  ],
  'GET /api/parent/students/*': { ...me, hacGrades },
  'GET /api/parent/students/*/grades': hacGrades,
  'POST /api/parent/students/*/chat': { reply: 'Jordan is doing well overall. AP Calculus BC is the lowest grade at 88, and the Titration lab report is due tomorrow.' },
}
fs.writeFileSync(path.join(dir, 'parent.json'), JSON.stringify(out, null, 2) + '\n')
console.log('wrote parent.json')
