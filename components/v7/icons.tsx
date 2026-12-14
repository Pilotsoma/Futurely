import React from 'react'

/** Throughline v7 icon set, drawn from the mock. 20px grid, 1.6 stroke, currentColor. */

type P = { className?: string }

function Svg({ children, className, vb = 20, sw = 1.6 }: { children: React.ReactNode; className?: string; vb?: number; sw?: number }) {
  return (
    <svg
      viewBox={`0 0 ${vb} ${vb}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  )
}

// Bottom tab bar (phones).
export const TodayIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M3.5 9 10 3.5 16.5 9v7a1 1 0 0 1-1 1h-3.2v-4.5H7.7V17H4.5a1 1 0 0 1-1-1z" /></Svg>
)
export const ClassesIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M3 5.5c2.5-1 4.8-1 7 .5 2.2-1.5 4.5-1.5 7-.5v10c-2.5-1-4.8-1-7 .5-2.2-1.5-4.5-1.5-7-.5z" /><path d="M10 6v10" /></Svg>
)
export const PlanIcon7 = ({ className }: P) => (
  <Svg className={className}><rect x="3" y="4.5" width="14" height="12.5" rx="2" /><path d="M3 8.5h14M7 2.8v3.4M13 2.8v3.4" /></Svg>
)
export const FutureIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M2.5 15.5 7.5 10l3 3 7-7.5" /><path d="M13 5.5h4.5V10" /></Svg>
)
export const ChatIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-4 3v-3H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5z" /></Svg>
)

// School site (myfuturely.app) tabs: the grade calculators and the tools page.
export const CalcIcon7 = ({ className }: P) => (
  <Svg className={className}><rect x="4" y="2.5" width="12" height="15" rx="2" /><path d="M7 6h6M7 10h.01M10 10h.01M13 10h.01M7 13.5h.01M10 13.5h.01M13 13.5h.01" /></Svg>
)
export const ToolsIcon7 = ({ className }: P) => (
  <Svg className={className}><rect x="3" y="3" width="5.5" height="5.5" rx="1.2" /><rect x="11.5" y="3" width="5.5" height="5.5" rx="1.2" /><rect x="3" y="11.5" width="5.5" height="5.5" rx="1.2" /><path d="M14.25 11.5v5.5M11.5 14.25H17" /></Svg>
)
export const StudentsIcon7 = ({ className }: P) => (
  <Svg className={className}><circle cx="8" cy="7" r="3" /><path d="M2.5 17c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5" /><path d="M13 4.2a3 3 0 0 1 0 5.6M15 12.8c1.4.5 2.3 1.9 2.6 4.2" /></Svg>
)
export const BellIcon7 =({ className }: P) => (
  <Svg className={className}><path d="M5 8.5a5 5 0 0 1 10 0c0 3.5 1.5 4.8 1.5 4.8h-13S5 12 5 8.5z" /><path d="M8.3 16a1.9 1.9 0 0 0 3.4 0" /></Svg>
)
export const EyeIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5-8-5.5-8-5.5z" /><circle cx="10" cy="10" r="2.4" /></Svg>
)
export const EyeOffIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5-8-5.5-8-5.5z" /><circle cx="10" cy="10" r="2.4" /><path d="M3.5 3.5l13 13" /></Svg>
)
export const WarnIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M10 3.2 17.5 16h-15z" /><path d="M10 8.4v3.4M10 14v.2" /></Svg>
)
export const PlugIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M7 3v4M13 3v4M5 7h10v2.5a5 5 0 0 1-10 0zM10 14.5V18" /></Svg>
)
export const CheckIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M4.5 10.5l3.5 3.5 7.5-8" /></Svg>
)
export const UserIcon7 = ({ className }: P) => (
  <Svg className={className}><circle cx="10" cy="7" r="3.3" /><path d="M3.3 17c.9-3.3 3.5-5 6.7-5s5.8 1.7 6.7 5" /></Svg>
)
export const SignOutIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M8 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h3M12.8 13.8 16.5 10l-3.7-3.8M16.5 10H8" /></Svg>
)
export const ShieldIcon7 = ({ className }: P) => (
  <Svg className={className}><path d="M10 2.8 16 5v4.6c0 3.4-2.4 6-6 7.6-3.6-1.6-6-4.2-6-7.6V5z" /><path d="M7.4 10l1.9 1.9 3.3-3.6" /></Svg>
)
export const ChevIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}><path d="m6 4 4 4-4 4" /></svg>
)
export const CloseIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" className={className}><path d="M4 4l8 8M12 4l-8 8" /></svg>
)
export const PlusIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" className={className}><path d="M8 3v10M3 8h10" /></svg>
)
export const ArrowUpRightIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}><path d="M5 13 13 5M6.5 5H13v6.5" /></svg>
)
export const SendIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}><path d="M9 14V4M4.5 8.5 9 4l4.5 4.5" /></svg>
)
export const MenuIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" className={className}><path d="M3.5 6h13M3.5 10h13M3.5 14h13" /></svg>
)
export const GearIcon7 = ({ className }: P) => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true" className={className}>
    <circle cx="10" cy="10" r="6.6" strokeWidth="2.6" strokeDasharray="2.6 2.584" />
    <circle cx="10" cy="10" r="5" strokeWidth="1.6" />
    <circle cx="10" cy="10" r="2" strokeWidth="1.6" />
  </svg>
)
/** Futurely AI symbol: a chat bubble with a rising line. Always white, sits on the blue gradient. */
export const AiSymbol = ({ className }: P) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M5.5 4h13A3.5 3.5 0 0 1 22 7.5v7a3.5 3.5 0 0 1-3.5 3.5H12l-4.5 3.6V18h-2A3.5 3.5 0 0 1 2 14.5v-7A3.5 3.5 0 0 1 5.5 4z" />
    <path d="M6.3 13.4 9.7 11l3 1.6 3.5-4" />
    <circle cx="16.7" cy="8.1" r="1.7" fill="#fff" stroke="none" />
  </svg>
)
