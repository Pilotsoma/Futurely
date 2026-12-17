'use client'

import React, { useEffect, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { initWebAuth, clearWebAuth } from '../../lib/authState'
import { api } from '../../lib/api'
import TopNav, { type NavItem } from '../../components/layout/TopNav'
import { ChatIcon7, GearIcon7, StudentsIcon7 } from '../../components/v7/icons'
import './parent.css'

const NAV: NavItem[] = [
  { href: '/parent/dashboard', label: 'Students', tab: 'Students', match: ['/parent/dashboard', '/parent/students'], Icon: StudentsIcon7 },
  { href: '/parent/ai', label: 'Futurely AI', tab: 'AI', match: ['/parent/ai'], Icon: ChatIcon7, ai: true },
  { href: '/parent/settings', label: 'Settings', tab: 'Settings', match: ['/parent/settings'], Icon: GearIcon7 },
]

export default function ParentLayout({ children }: { children: React.ReactNode }) {
  const router   = useRouter()
  const pathname = usePathname()
  const [checked, setChecked] = useState(false)
  const [fullName, setFullName] = useState('Parent')

  useEffect(() => {
    async function checkAuth() {
      const ok = await initWebAuth()
      if (!ok) { router.replace('/login'); return }
      // Ask the server who this is. The copy in localStorage can be missing
      // (Google sign-in lands here without one) or left from someone else.
      const cached = JSON.parse(localStorage.getItem('ns_user') ?? 'null') as { role?: string; name?: string | null } | null
      const fresh = await api.authMe().catch(() => null)
      if (fresh) localStorage.setItem('ns_user', JSON.stringify({ ...cached, ...fresh }))
      const user = fresh ?? cached
      if (user?.role !== 'PARENT') { router.replace('/dashboard'); return }
      setChecked(true)
      if (user?.name) setFullName(user.name)
    }
    void checkAuth()
  }, [router])

  function handleLogout() {
    clearWebAuth()
    localStorage.removeItem('ns_user')
    router.push('/login')
  }

  if (!checked) return null

  const initials = fullName.trim().split(/\s+/).map(p => p.charAt(0)).join('').slice(0, 2).toUpperCase() || 'P'

  return (
    <div className="t7-app ns-scale-shell">
      <TopNav
        pathname={pathname}
        fullName={fullName}
        initials={initials}
        gradeLine="Parent account"
        updatedLabel={null}
        updatedTitle={null}
        connLine=""
        statusTone="ok"
        isAdmin={false}
        isDev={false}
        onLogout={handleLogout}
        nav={NAV}
        homeHref="/parent/dashboard"
        settingsHref="/parent/settings"
        showGear={false}
        showBell={false}
      />
      <main className="t7-main pa-shell">{children}</main>
    </div>
  )
}
