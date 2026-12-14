import { redirect } from 'next/navigation'
import { getSiteMode } from '@/lib/siteMode.server'
import StudentTools from './StudentTools'

// Tools are on the school site (myfuturely.app) only. The proxy already sends
// /tools home on the full site; this covers any request it does not see.
export default async function ToolsPage() {
  if (await getSiteMode() !== 'school') redirect('/dashboard')
  return <StudentTools />
}
