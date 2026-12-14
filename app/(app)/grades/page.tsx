import { Suspense } from 'react'
import { getSiteMode } from '@/lib/siteMode.server'
import GradesTab from './GradesTab'
import GradeCalculators from './GradeCalculators'

// /grades is the Grades tab of Classes. /grades/classwork renders the same tab.
// The school site (myfuturely.app) has no school portal, so there /grades holds
// the grade calculators instead, and the proxy sends /grades/* back here.
export default async function GradesPage() {
  if (await getSiteMode() === 'school') {
    return (
      <Suspense fallback={null}>
        <GradeCalculators />
      </Suspense>
    )
  }
  return <GradesTab />
}
