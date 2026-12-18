'use client'

import React from 'react'
import { useUiLook } from '../../../lib/uiLook'
import PlanSky from './PlanSky'
import PlanClassic from './_classic/PlanClassic'

/** Plan follows Settings → Appearance → "Sky look", like Today and Classes: the redesign there, the original page otherwise. */
export default function PlannerPage() {
  return useUiLook() === 'sky' ? <PlanSky /> : <PlanClassic />
}
