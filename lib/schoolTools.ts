// The tools the school site (myfuturely.app) offers in place of the school
// portal pages. Today lists them; each one lives on Grades, Tools or My Future.
// `mark` is a class-marker colour from v7.css (.t7-mk.<mark>).

export interface SchoolTool {
  href: string
  name: string
  desc: string
  mark: 'eng' | 'calc' | 'hist' | 'span' | 'chem' | 'pe'
}

export const SCHOOL_TOOLS: SchoolTool[] = [
  { href: '/grades?calc=average', name: 'Weighted average', desc: 'Your class grade from its category weights.', mark: 'calc' },
  { href: '/grades?calc=gpa', name: 'GPA calculator', desc: 'Weighted and unweighted GPA from your classes.', mark: 'hist' },
  { href: '/grades?calc=final', name: 'Final exam grade', desc: 'The score you need on the final.', mark: 'eng' },
  { href: '/colleges?tab=colleges', name: 'College chances', desc: 'Your chances from your GPA and SAT.', mark: 'span' },
  { href: '/tools#timer', name: 'Study timer', desc: 'Focus in short blocks with breaks.', mark: 'chem' },
  { href: '/tools#sat-act', name: 'SAT and ACT converter', desc: 'The matching score on the other test.', mark: 'pe' },
]
