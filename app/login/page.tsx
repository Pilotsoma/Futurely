import { Suspense } from 'react'
import LoginForm from './LoginForm'
import { DAYPART_SCRIPT } from '../_landing/daypart'

export default function LoginPage() {
  return (
    <>
      {/* Sets the time-of-day blue before the page paints, so the panel never flashes. */}
      <script dangerouslySetInnerHTML={{ __html: DAYPART_SCRIPT }} />
      <Suspense>
        <LoginForm />
      </Suspense>
    </>
  )
}
