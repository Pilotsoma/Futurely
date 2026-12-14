import type { Metadata } from 'next'
import LegalDoc from '../_legal/LegalDoc'
import { PRIVACY_INTRO, PRIVACY_SECTIONS } from '@/lib/legalText'

export const metadata: Metadata = { title: 'Privacy Policy · myFuturely' }

export default function PrivacyPage() {
  return <LegalDoc title="Privacy Policy" intro={PRIVACY_INTRO} sections={PRIVACY_SECTIONS} other={{ href: '/terms', label: 'Terms of Service' }} />
}
