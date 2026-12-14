import fs from 'node:fs'
import path from 'node:path'
import { generalSans } from './_landing/font'
import Landing from './_landing/Landing'
import { LANDING_ASSETS, type AssetFlags } from './_landing/assets'
import { STATIC_SCRIPT } from './_landing/staticMode'
import { DAYPART_SCRIPT } from './_landing/daypart'
import './_landing/daypart.css'
import './_landing/landing.css'

// Without JavaScript nothing would reveal the hidden starting states, so show them.
const NOSCRIPT_CSS = '.lp [data-reveal],.lp .chip__name,.lp .chip__grade,.lp .s-path,.lp .s-rise,.lp .s-feat,.lp .s-path__stage,.lp .s-rise__stage,.lp .s-feat__stage{visibility:visible!important}'
  + '.lp .s-desk__media,.lp .tx,.lp .chip__bg,.lp .insight__caption,.lp .insight__heading,.lp .insight__dot,.lp .insight__value,.lp .insight__axis,.lp .insight__path,.lp .s-feat__shot,.lp .s-feat__body,.lp .s-end__media,.lp .s-end__follow{opacity:1!important}'

function exists(src: string): boolean {
  return fs.existsSync(path.join(process.cwd(), 'public', src))
}

export default function LandingPage() {
  const assets = Object.fromEntries(
    Object.entries(LANDING_ASSETS).map(([key, src]) => [key, exists(src)]),
  ) as AssetFlags
  return (
    <>
      {/* The hero photo is the first thing on screen, so fetch it before anything else. */}
      <link rel="preload" as="image" href={LANDING_ASSETS.deskNight} fetchPriority="high" />
      {/* Sets html.lp-static and the time-of-day blue before the page paints, so neither flashes. */}
      <script dangerouslySetInnerHTML={{ __html: STATIC_SCRIPT + DAYPART_SCRIPT }} />
      <noscript><style>{NOSCRIPT_CSS}</style></noscript>
      <Landing fontClass={generalSans.variable} assets={assets} />
    </>
  )
}
