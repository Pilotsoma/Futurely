// Infinite Campus JSON → the HAC shapes the Grades tab reads. Synthetic fixtures
// shaped like the Campus Student portal routes (/resources/portal/grades,
// /resources/portal/roster, /api/portal/assignment/listView); no real student data.

import {
  mapClasswork, mapSchedule, mapContacts, mapAssignment, courseAverage, teacherEmailsFromSections, usDate,
  type IcGradesSchool, type IcRosterCourse, type IcAssignment,
} from '../icMapping'

const GRADES: IcGradesSchool[] = [{
  schoolID: 1,
  displayName: 'Example High',
  terms: [
    {
      termID: 101, termName: 'Q1', termSeq: 1, startDate: '2026-08-12', endDate: '2026-10-10',
      courses: [
        { sectionID: 501, courseName: 'AP Biology', teacherDisplay: 'Lee, Ana', gradingTasks: [{ taskName: 'Quarter Grade', score: 'A', percent: 94.5 }] },
      ],
    },
    {
      termID: 102, termName: 'Q2', termSeq: 2, startDate: '2026-10-13', endDate: '2026-12-19',
      courses: [
        { sectionID: 501, courseName: 'AP Biology', roomName: '', teacherDisplay: 'Lee, Ana', gradingTasks: [{ taskName: 'Quarter Grade', progressScore: 'A-', progressPercent: 91.234 }] },
        { sectionID: 502, courseName: 'English 11', teacherDisplay: '', gradingTasks: [{ taskName: 'Quarter Grade', progressScore: 'B+' }] },
        { sectionID: 503, courseName: 'Dropped Elective', dropped: true, gradingTasks: [] },
      ],
    },
  ],
}]

const BIO_PLACEMENTS = [
  { termID: 101, termName: 'Q1', periodName: '3', roomName: 'S-12', startDate: '2026-08-12', endDate: '2026-10-10' },
  { termID: 102, termName: 'Q2', periodName: '3', roomName: 'S-12', startDate: '2026-10-13', endDate: '2026-12-19' },
]

const ROSTER: IcRosterCourse[] = [
  { sectionID: 501, courseName: 'AP Biology', courseNumber: 'B1234', sectionNumber: '2', teacherDisplay: 'Lee, Ana', schoolName: 'Example High', sectionPlacements: BIO_PLACEMENTS },
  { sectionID: 502, courseName: 'English 11', courseNumber: 'E1100', sectionNumber: '1', teacherDisplay: 'Park, Jo', roomName: '', schoolName: 'Example High',
    sectionPlacements: [{ termID: 102, termName: 'Q2', periodName: '1', roomName: 'E-4', startDate: '2026-10-13', endDate: '2026-12-19' }] },
  // IC can list a section once per term; it must show once.
  { sectionID: 501, courseName: 'AP Biology', courseNumber: 'B1234', sectionNumber: '2', teacherDisplay: 'Lee, Ana', sectionPlacements: BIO_PLACEMENTS },
  { sectionID: 504, courseName: 'Old Class', dropped: true },
]

const ASSIGNMENTS: IcAssignment[] = [
  { sectionID: 501, assignmentName: 'Cell Lab', dueDate: '2026-11-03T00:00:00', scorePoints: '18', totalPoints: 20, termIDs: [102], groupName: 'Labs' },
  { sectionID: 501, assignmentName: 'Unit 3 Test', dueDate: '2026-12-01', score: '45', scorePercentage: '90', totalPoints: '50', termIDs: [102] },
  { sectionID: 501, assignmentName: 'Q1 Quiz', dueDate: '2026-09-01', scorePoints: 10, totalPoints: 10, termIDs: [101] },
  { sectionID: 501, assignmentName: 'Missed HW', dueDate: '2026-11-20', missing: true, totalPoints: 10, termIDs: [102] },
  { sectionID: 501, assignmentName: 'Dropped Quiz', dueDate: '2026-11-10', dropped: true, scorePoints: 2, totalPoints: 10, termIDs: [102] },
  { sectionID: 501, assignmentName: 'Inactive', dueDate: '2026-11-11', active: false, scorePoints: 1, totalPoints: 10, termIDs: [102] },
  { sectionID: 502, assignmentName: 'Essay', dueDate: '2026-12-05', totalPoints: 100, termIDs: [102] },
]

const DEC_14 = new Date(2026, 11, 14)
const input = { grades: GRADES, roster: ROSTER, assignments: ASSIGNMENTS }

describe('mapClasswork', () => {
  it('shows the term running today, with terms as the period picker', () => {
    const out = mapClasswork(input, undefined, DEC_14)
    expect(out.availablePeriods).toEqual(['Q1', 'Q2'])
    expect(out.currentPeriod).toBe('Q2')
    expect(out.classes.map(c => c.name)).toEqual(['AP Biology', 'English 11'])
  })

  it('fills period, teacher and room from the roster when the grade row lacks them', () => {
    const [bio, eng] = mapClasswork(input, undefined, DEC_14).classes
    expect(bio).toMatchObject({ period: '3', teacher: 'Lee, Ana', room: 'S-12', average: '91.23' })
    expect(eng).toMatchObject({ period: '1', teacher: 'Park, Jo', room: 'E-4', average: 'B+' })
  })

  it('lists this term\'s assignments newest first in the HAC score shape', () => {
    const bio = mapClasswork(input, undefined, DEC_14).classes[0]
    expect(bio.scores).toEqual([
      { name: 'Unit 3 Test', category: '', score: 45, totalPoints: 50, percentage: '90.00%', dateDue: '12/01/2026' },
      { name: 'Missed HW', category: '', score: null, totalPoints: 10, percentage: 'Missing', dateDue: '11/20/2026' },
      { name: 'Dropped Quiz', category: '', score: null, totalPoints: 10, percentage: 'Dropped', dateDue: '11/10/2026' },
      { name: 'Cell Lab', category: 'Labs', score: 18, totalPoints: 20, percentage: '90.00%', dateDue: '11/03/2026' },
    ])
  })

  it('switches to the requested term by name, case-insensitively', () => {
    const out = mapClasswork(input, 'q1', DEC_14)
    expect(out.currentPeriod).toBe('Q1')
    expect(out.classes).toHaveLength(1)
    expect(out.classes[0].average).toBe('94.50')
    expect(out.classes[0].scores.map(s => s.name)).toEqual(['Q1 Quiz'])
  })

  it('between terms, falls back to the latest term with grades', () => {
    expect(mapClasswork(input, undefined, new Date(2027, 6, 1)).currentPeriod).toBe('Q2')
  })

  it('returns an empty, well-formed result when IC sends nothing', () => {
    expect(mapClasswork({ grades: [], roster: [], assignments: [] }, undefined, DEC_14))
      .toEqual({ classes: [], availablePeriods: [], currentPeriod: '' })
  })
})

describe('mapAssignment', () => {
  it('works out the percentage from points when IC gives none', () => {
    expect(mapAssignment({ assignmentName: 'Quiz', scorePoints: 7, totalPoints: 8 }).percentage).toBe('87.50%')
  })

  it('leaves an ungraded assignment blank', () => {
    expect(mapAssignment({ assignmentName: 'Essay', totalPoints: 100 }))
      .toMatchObject({ score: null, totalPoints: 100, percentage: '' })
  })

  it('reads a category name when IC sends one', () => {
    expect(mapAssignment({ assignmentName: 'X', categoryName: 'Homework' }).category).toBe('Homework')
  })
})

describe('courseAverage', () => {
  it('prefers a percent over a letter, and in-progress over posted', () => {
    expect(courseAverage([{ progressPercent: '88.5', percent: 70 }])).toBe('88.50')
    expect(courseAverage([{ progressScore: 'B' }, { percent: 81 }])).toBe('81.00')
    expect(courseAverage([{ score: 'P' }])).toBe('P')
    expect(courseAverage([])).toBeNull()
  })
})

describe('mapSchedule', () => {
  it('returns one HAC-keyed row per section, ordered by period', () => {
    expect(mapSchedule(ROSTER, DEC_14)).toEqual([
      { courseCode: 'E1100 - 1', courseName: 'English 11', period: '1', teacher: 'Park, Jo', room: 'E-4', terms: 'Q2', building: 'Example High' },
      { courseCode: 'B1234 - 2', courseName: 'AP Biology', period: '3', teacher: 'Lee, Ana', room: 'S-12', terms: 'Q1, Q2', building: 'Example High' },
    ])
  })
})

describe('teacher contacts', () => {
  it('picks valid emails out of section details, whatever the field spelling', () => {
    const emails = teacherEmailsFromSections([
      { teachers: [{ lastName: 'Lee', firstName: 'Ana', email: 'alee@school.example' }] },
      { teachers: [{ displayName: 'Park, Jo', emailAddress: 'not-an-email' }] },
      { notTeachers: true },
    ])
    expect([...emails]).toEqual([['lee, ana', 'alee@school.example']])
  })

  it('groups courses by teacher in the HAC contact shape', () => {
    const emails = new Map([['lee, ana', 'alee@school.example']])
    expect(mapContacts(ROSTER, emails, DEC_14)).toEqual({
      teachers: [
        { name: 'Park, Jo', email: '', room: 'E-4', building: 'Example High', courses: [{ courseName: 'English 11', period: '1' }] },
        { name: 'Lee, Ana', email: 'alee@school.example', room: 'S-12', building: 'Example High', courses: [{ courseName: 'AP Biology', period: '3' }] },
      ],
    })
  })
})

describe('usDate', () => {
  it('formats IC ISO dates the way HAC does', () => {
    expect(usDate('2026-01-05T00:00:00')).toBe('01/05/2026')
    expect(usDate(null)).toBe('')
  })
})
