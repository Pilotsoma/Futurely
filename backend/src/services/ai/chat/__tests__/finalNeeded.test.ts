import { calculateFinalNeeded } from '../semesterTools'

describe('calculateFinalNeeded', () => {
  it('demo AP Calc: 92, 90, 88 with a 15% final needs a 90 for a 90 average', () => {
    const r = calculateFinalNeeded({ sixWeeksGrades: [92, 90, 88], targetAverage: 90, examWeightPercent: 15 })
    expect(r).toMatchObject({ status: 'needed', neededScore: 90 })
    if (r.status === 'needed') expect(r.formula).toContain('15% × final exam')
  })
  it('rounds the needed score up, never down', () => {
    const r = calculateFinalNeeded({ sixWeeksGrades: [89, 89, 89], targetAverage: 90, examWeightPercent: 20 })
    expect(r).toMatchObject({ status: 'needed', neededScore: 94 })
  })
  it('says impossible when even 100 is not enough', () => {
    expect(calculateFinalNeeded({ sixWeeksGrades: [70, 72, 71], targetAverage: 90, examWeightPercent: 15 }).status).toBe('impossible')
  })
  it('says guaranteed when a 0 still reaches the target', () => {
    expect(calculateFinalNeeded({ sixWeeksGrades: [100, 100, 100], targetAverage: 80, examWeightPercent: 15 }).status).toBe('guaranteed')
  })
  it('uses custom weights and rejects weights that do not add to 100', () => {
    expect(calculateFinalNeeded({ sixWeeksGrades: [90, 90], targetAverage: 90, examWeightPercent: 20, sixWeeksWeightsPercent: [40, 40] })).toMatchObject({ status: 'needed', neededScore: 90 })
    expect(calculateFinalNeeded({ sixWeeksGrades: [90, 90], targetAverage: 90, examWeightPercent: 20, sixWeeksWeightsPercent: [40, 30] }).status).toBe('invalid')
  })
  it('refuses to run without an exam weight', () => {
    expect(calculateFinalNeeded({ sixWeeksGrades: [90, 90, 90], targetAverage: 90, examWeightPercent: NaN }).status).toBe('invalid')
  })
})

// Hand-checkable example: grades 88, 91, 85, final worth 15%.
//   Each six weeks counts (100 − 15) ÷ 3 = 28.33%.
//   Six weeks part: (88 + 91 + 85) × 0.85 ÷ 3 = 264 × 0.2833… = 74.8
//   For a 90: (90 − 74.8) ÷ 0.15 = 101.33 → more than 100, so impossible.
//   Best possible: 74.8 + 0.15 × 100 = 89.8.
//   For an 85: (85 − 74.8) ÷ 0.15 = 68.
describe('calculateFinalNeeded — worked example 88, 91, 85 with a 15% final', () => {
  const base = { sixWeeksGrades: [88, 91, 85], examWeightPercent: 15 }

  it('target 90 is impossible: needs 101.34, best possible is 89.8', () => {
    const r = calculateFinalNeeded({ ...base, targetAverage: 90 })
    expect(r).toMatchObject({ status: 'impossible', neededScore: 101.34, bestPossibleAverage: 89.8 })
    if (r.status !== 'impossible') return
    expect(r.formula).toBe(
      'Semester average = 28.33% × 1st six weeks (88) + 28.33% × 2nd six weeks (91) + 28.33% × 3rd six weeks (85) + 15% × final exam',
    )
    expect(r.steps).toEqual([
      'Each six weeks counts (100% − 15%) ÷ 3 = 28.33%.',
      'Six weeks part: (88 + 91 + 85) × 85% ÷ 3 = 74.8.',
      'Needed on the final: (90 − 74.8) ÷ 0.15 = 101.33.',
      "That is more than 100, so 90 can't be reached. A 100 on the final gives 89.8.",
    ])
  })

  it('target 85 needs exactly 68', () => {
    const r = calculateFinalNeeded({ ...base, targetAverage: 85 })
    expect(r).toMatchObject({ status: 'needed', neededScore: 68 })
    if (r.status === 'needed') expect(r.steps[2]).toBe('Needed on the final: (85 − 74.8) ÷ 0.15 = 68.')
  })

  it('target 70 is already guaranteed: a 0 on the final still gives 74.8', () => {
    const r = calculateFinalNeeded({ ...base, targetAverage: 70 })
    expect(r).toMatchObject({ status: 'guaranteed', averageWithZeroOnFinal: 74.8 })
    if (r.status === 'guaranteed') expect(r.steps[3]).toBe('That is 0 or less, so even a 0 on the final gives 74.8, which reaches 70.')
  })

  it('a target reachable only with exactly 100 is "needed 100", not impossible', () => {
    // 74.8 + 0.15 × 100 = 89.8
    expect(calculateFinalNeeded({ ...base, targetAverage: 89.8 })).toMatchObject({ status: 'needed', neededScore: 100 })
  })

  it('never assumes a weight: missing, zero or 100% exam weight is refused', () => {
    for (const w of [undefined, 0, 100] as unknown as number[]) {
      const r = calculateFinalNeeded({ ...base, targetAverage: 90, examWeightPercent: w })
      expect(r.status).toBe('invalid')
    }
  })
})

describe('final-exam rules in the prompts', () => {
  it('quick chat and Agent Mode must ask for the weight and give the result without the working', async () => {
    const { buildToolLoopSystemPrompt, TOOL_DEFINITIONS } = await import('../toolDefinitions')
    const { buildChatSystemPrompt } = await import('../../../agent/prompts/chat.prompt')
    const quick = buildToolLoopSystemPrompt(true)
    expect(quick).toMatch(/ask for it/)
    expect(quick).toMatch(/never assume a weight/)
    for (const prompt of [quick, buildChatSystemPrompt('USER')]) {
      expect(prompt).toMatch(/Do not show the formula or the steps unless the student asks/)
    }
    const { buildGpaSystemPrompt } = await import('../../../agent/prompts/gpa.prompt')
    for (const prompt of [buildChatSystemPrompt('USER'), buildGpaSystemPrompt('USER')]) {
      expect(prompt).toMatch(/Do not show the calculation or the steps unless the student asks/)
    }
    const def = TOOL_DEFINITIONS.find(t => t.function.name === 'calculate_final_needed')!
    expect(def.function.parameters?.required).toContain('examWeightPercent')
  })
})

describe('calculateFinalNeeded — real AP Calc check', () => {
  it('88, 88, 95 (3rd in progress), 15% final, target 90 → 88.12, and says it rounded up', () => {
    const r = calculateFinalNeeded({ sixWeeksGrades: [88, 88, 95], targetAverage: 90, examWeightPercent: 15 })
    expect(r).toMatchObject({ status: 'needed', neededScore: 88.12 })
    if (r.status === 'needed') expect(r.steps[2]).toBe('Needed on the final: (90 − 76.78) ÷ 0.15 = 88.11…, rounded up to 88.12.')
  })
})
