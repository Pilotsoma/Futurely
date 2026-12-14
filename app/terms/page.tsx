import type { Metadata } from 'next'
import LegalDoc from '../_legal/LegalDoc'
import { TOS_INTRO, TOS_SECTIONS } from '@/lib/legalText'

export const metadata: Metadata = { title: 'Terms of Service · myFuturely' }

export default function TermsPage() {
  return <LegalDoc title="Terms of Service" intro={TOS_INTRO} sections={TOS_SECTIONS} other={{ href: '/privacy', label: 'Privacy Policy' }} />
}
