import { Suspense } from 'react'
import LoginForm from './LoginForm'

export default function LoginPage() {
  return (
    <>
      {/* The time-of-day blue is set before paint by the boot script in app/layout.tsx.
          No <script> here: React can't run one rendered on a client navigation, and warns. */}
      <Suspense>
        <LoginForm />
      </Suspense>
    </>
  )
}
