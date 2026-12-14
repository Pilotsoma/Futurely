// Implementations for all 14 AI chat tools.
//
// Design rules:
// - Tools never take userId as a parameter — it is closed over from auth.
// - On error or missing connection: return { available: false, reason } instead of throwing.
// - Demo account: use canned data handlers; never call HAC.
// - No PII (name, email, grade values as raw strings) in log messages.

import { prisma } from '../../../lib/prisma'
import { logger } from '../../../common/logger'
import { readHacCache, CLASSWORK_TTL_MS, REPORT_CARD_TTL_MS, ATTENDANCE_TTL_MS, PROGRESS_TTL_MS, HAC_CACHE_TTL_MS } from '../../../lib/hacCache'
import {
  liveGrades,
  liveTranscript,
  liveReportCard,
  liveProgressReport,
  liveAttendance,
  findCanonicalPeriod,
} from '../../../lib/hacLiveFetch'
import { gatherRoadmapCore } from '../../roadmap/roadmapCore.service'
import { getCollegeChances } from '../../collegeChances'
import {
  demoClasswork,
  DEMO_GRADING_PERIODS,
  demoReportCard,
  demoProgressReport,
  demoAttendance,
  demoTranscript,
} from '../../../integrations/grades/demoGradesData'

// ── Shared response types ─────────────────────────────────────────────────────

type ToolUnavailable = { available: false; reason: string }
type ToolResult = unknown

function unavailable(reason: string): ToolUnavailable {
  return { available: false, reason }
}

// ── Context passed to every tool ─────────────────────────────────────────────
export interface ToolContext {
  userId: number
  isDemoAccount: boolean
  ipAddress: string
}

// ── 1. get_current_grades ────────────────────────────────────────────────────
export async function getCurrentGrades(ctx: ToolContext): Promise<ToolResult> {
  if (ctx.isDemoAccount) {
    return demoClasswork()
  }
  const cached = await readHacCache(ctx.userId, 'classwork:__default__', CLASSWORK_TTL_MS)
  if (cached !== null) return cached
  // Cache missing or stale: fetch the current period from the portal now.
  if ((await noDataReason(ctx.userId)) === 'portal_not_connected') return unavailable('portal_not_connected')
  const live = await liveGrades(ctx.userId)
  return live.ok ? live.data : unavailable(live.reason)
}

/** No cached data: say whether the portal isn't connected at all, or just hasn't synced. */
async function noDataReason(userId: number): Promise<string> {
  const conn = await prisma.schoolConnection
    .findUnique({ where: { userId }, select: { id: true } })
    .catch(() => undefined)
  return conn === null ? 'portal_not_connected' : 'no_cache'
}

// ── 2. get_grades_period ─────────────────────────────────────────────────────
export async function getGradesPeriod(
  ctx: ToolContext,
  period: string,
): Promise<ToolResult> {
  if (ctx.isDemoAccount) {
    // Same rules as a real portal: the period must be one of the demo's
    // grading periods, and the grades returned belong to that period.
    const canonical = findCanonicalPeriod(period, DEMO_GRADING_PERIODS)
    if (!canonical) {
      return {
        available: false,
        reason: 'period_not_found',
        availablePeriods: DEMO_GRADING_PERIODS,
        hint: 'Use one of the period names in availablePeriods exactly as shown.',
      }
    }
    return demoClasswork(canonical)
  }

  // Pre-validate and normalise the period name against the list of periods
  // known from the current-grades cache before hitting HAC.
  // The model may pass natural-language descriptions ("last six weeks",
  // "1st six weeks") — matching is case-insensitive and whitespace-trimmed.
  // findCanonicalPeriod returns the exact HAC spelling, which is what both
  // the cache key and the HAC period-switch POST need.
  const defaultCached = await readHacCache(ctx.userId, 'classwork:__default__', CLASSWORK_TTL_MS) as {
    availablePeriods?: string[]
  } | null
  const knownPeriods: string[] | undefined = defaultCached?.availablePeriods

  let canonicalPeriod = period.trim()
  if (knownPeriods && knownPeriods.length > 0) {
    const found = findCanonicalPeriod(period, knownPeriods)
    if (!found) {
      return {
        available: false,
        reason: 'period_not_found',
        availablePeriods: knownPeriods,
        hint: 'Use one of the period names in availablePeriods exactly as shown.',
      }
    }
    canonicalPeriod = found
  }

  const cacheKey = `classwork:${canonicalPeriod}`
  const cached = await readHacCache(ctx.userId, cacheKey, CLASSWORK_TTL_MS)
  if (cached !== null) return cached

  // Live fetch on cache miss.  liveGrades does its own post-fetch currentPeriod
  // check and will return period_not_found (with availablePeriods) if HAC
  // silently returned the wrong period.
  const result = await liveGrades(ctx.userId, canonicalPeriod)
  if (!result.ok) {
    if (result.reason === 'period_not_found') {
      return {
        available: false,
        reason: 'period_not_found',
        availablePeriods: result.availablePeriods ?? [],
        hint: 'Use one of the period names in availablePeriods exactly as shown.',
      }
    }
    return unavailable(result.reason)
  }
  return result.data
}

// ── 3. get_report_card ───────────────────────────────────────────────────────
export async function getReportCardTool(ctx: ToolContext, period?: string): Promise<ToolResult> {
  if (ctx.isDemoAccount) {
    return demoReportCard()
  }

  // For period-specific report-card requests, pre-validate and normalise the
  // period name against reportingPeriods from the default report-card cache.
  // Report cards use `reportingPeriods` (not `availablePeriods`) as the field.
  let canonicalPeriod = period?.trim()
  if (canonicalPeriod) {
    const defaultCached = await readHacCache(ctx.userId, 'reportCard:__default__', REPORT_CARD_TTL_MS) as {
      reportingPeriods?: string[]
    } | null
    const knownPeriods = defaultCached?.reportingPeriods
    if (knownPeriods && knownPeriods.length > 0) {
      const found = findCanonicalPeriod(canonicalPeriod, knownPeriods)
      if (!found) {
        return {
          available: false,
          reason: 'period_not_found',
          availablePeriods: knownPeriods,
          hint: 'Use one of the period names in availablePeriods exactly as shown.',
        }
      }
      canonicalPeriod = found
    }
  }

  const cacheKey = `reportCard:${canonicalPeriod ?? '__default__'}`
  const cached = await readHacCache(ctx.userId, cacheKey, REPORT_CARD_TTL_MS)
  if (cached !== null) return cached

  // liveReportCard does its own post-fetch currentPeriod check and will return
  // period_not_found (with availablePeriods) when HAC silently returned the
  // wrong period.
  const result = await liveReportCard(ctx.userId, canonicalPeriod)
  if (!result.ok) {
    if (result.reason === 'period_not_found') {
      return {
        available: false,
        reason: 'period_not_found',
        availablePeriods: result.availablePeriods ?? [],
        hint: 'Use one of the period names in availablePeriods exactly as shown.',
      }
    }
    return unavailable(result.reason)
  }
  return result.data
}

// ── 4. get_progress_report ───────────────────────────────────────────────────
export async function getProgressReportTool(ctx: ToolContext): Promise<ToolResult> {
  if (ctx.isDemoAccount) {
    return demoProgressReport()
  }
  const cached = await readHacCache(ctx.userId, 'progressReport:__default__', PROGRESS_TTL_MS)
  if (cached !== null) return cached

  const result = await liveProgressReport(ctx.userId)
  if (!result.ok) return unavailable(result.reason)
  return result.data
}

// ── 5. get_transcript ────────────────────────────────────────────────────────
export async function getTranscriptTool(ctx: ToolContext, year?: string): Promise<ToolResult> {
  if (ctx.isDemoAccount) {
    const full = demoTranscript()
    if (year) {
      return {
        ...full,
        semesters: full.semesters.filter((s) => s.year === year),
      }
    }
    // Return last 4 semesters
    const sems = full.semesters.slice(-4)
    return { ...full, semesters: sems }
  }

  const cached = await readHacCache(ctx.userId, 'transcript', HAC_CACHE_TTL_MS['transcript'] ?? 24 * 60 * 60 * 1000)
  if (cached !== null) {
    // Filter by year if requested
    if (year) {
      const t = cached as { semesters?: Array<{ year: string }> }
      const filtered = t.semesters?.filter((s) => s.year === year) ?? []
      return { ...t, semesters: filtered }
    }
    const t = cached as { semesters?: Array<unknown> }
    const sems = t.semesters?.slice(-4) ?? []
    return { ...t, semesters: sems }
  }

  const result = await liveTranscript(ctx.userId)
  if (!result.ok) return unavailable(result.reason)

  if (year) {
    const t = result.data as { semesters?: Array<{ year: string }> }
    const filtered = t.semesters?.filter((s) => s.year === year) ?? []
    return { ...t, semesters: filtered }
  }
  const t = result.data as { semesters?: Array<unknown> }
  const sems = t.semesters?.slice(-4) ?? []
  return { ...t, semesters: sems }
}

// ── 6. get_attendance ────────────────────────────────────────────────────────
export async function getAttendanceTool(ctx: ToolContext, monthOffset: number): Promise<ToolResult> {
  if (ctx.isDemoAccount) {
    return demoAttendance()
  }
  const cacheKey = `attendance:${monthOffset}`
  const cached = await readHacCache(ctx.userId, cacheKey, ATTENDANCE_TTL_MS)
  if (cached !== null) return cached

  const result = await liveAttendance(ctx.userId, monthOffset)
  if (!result.ok) return unavailable(result.reason)
  return result.data
}

// ── 7. get_gpa ───────────────────────────────────────────────────────────────
export async function getGpaTool(ctx: ToolContext): Promise<ToolResult> {
  // Try transcript cache first (most authoritative source)
  const transcriptTtl = HAC_CACHE_TTL_MS['transcript'] ?? 24 * 60 * 60 * 1000
  const cached = await readHacCache(ctx.userId, 'transcript', transcriptTtl)
  if (cached !== null) {
    const t = cached as { weightedGPA?: string; unweightedGPA?: string; classRank?: string }
    if (t.weightedGPA ?? t.unweightedGPA) {
      return {
        weightedGpa: t.weightedGPA ? parseFloat(t.weightedGPA) : null,
        unweightedGpa: t.unweightedGPA ? parseFloat(t.unweightedGPA) : null,
        classRank: t.classRank ?? null,
        source: 'transcript',
      }
    }
  }

  // Fall back to Profile table
  try {
    const profile = await prisma.profile.findUnique({
      where: { userId: ctx.userId },
      select: { weightedGpa: true, unweightedGpa: true },
    })
    if (profile) {
      return {
        weightedGpa: profile.weightedGpa,
        unweightedGpa: profile.unweightedGpa,
        classRank: null,
        source: 'profile',
      }
    }
  } catch (e) {
    logger.warn('tool_get_gpa_db_failed', { error: e instanceof Error ? e.message : String(e) })
  }

  return unavailable('no_data')
}

// ── 8. get_assignments ───────────────────────────────────────────────────────
export async function getAssignmentsTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    const startOfToday = new Date()
    startOfToday.setUTCHours(0, 0, 0, 0)
    const until = new Date(startOfToday.getTime() + 15 * 24 * 60 * 60 * 1000)
    const mine = {
      userId: ctx.userId,
      completed: false,
      OR: [
        { source: { notIn: ['SEED', 'HAC'] }, user: { isDemoAccount: false } },
        { source: 'SEED', user: { isDemoAccount: true } },
      ],
    }
    // Upcoming (today through 14 days out) is what "what's due" means; older
    // unfinished items are only counted, so they can't crowd out this week.
    const [assignments, overdueCount] = await Promise.all([
      prisma.assignment.findMany({
        where: { ...mine, dueDate: { gte: startOfToday, lt: until } },
        orderBy: { dueDate: 'asc' },
        take: 20,
        select: { title: true, subject: true, dueDate: true, source: true },
      }),
      prisma.assignment.count({ where: { ...mine, dueDate: { lt: startOfToday } } }),
    ])
    const fromApp = assignments.map((a) => ({
      title: a.title,
      subject: a.subject,
      dueDate: a.dueDate.toISOString().slice(0, 10),
      source: a.source === 'CANVAS' ? 'Canvas' : a.source === 'GOOGLE_CLASSROOM' ? 'Google Classroom' : a.source === 'GOOGLE_TASKS' ? 'Google Tasks' : 'Planner',
    }))
    const fromHac = ctx.isDemoAccount ? [] : await upcomingHacAssignments(ctx.userId)
    const upcoming = [...fromApp, ...fromHac].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    return {
      today: startOfToday.toISOString().slice(0, 10),
      checked: ctx.isDemoAccount ? ['planner'] : ['planner', 'Canvas', 'Google Classroom', 'Google Tasks', 'school portal (HAC)'],
      upcoming,
      overdueUnfinishedCount: overdueCount,
    }
  } catch (e) {
    logger.warn('tool_get_assignments_failed', { error: e instanceof Error ? e.message : String(e) })
    return unavailable('fetch_error')
  }
}

/**
 * Upcoming HAC assignments: the portal lists them in current classwork with a
 * due date and no score yet. They aren't stored as assignment rows, so they
 * come from the cached classwork. Today through the next 14 days, at most 15.
 */
export async function upcomingHacAssignments(
  userId: number,
  now: Date = new Date(),
): Promise<Array<{ title: string; subject: string; dueDate: string; source: 'HAC' }>> {
  const cached = await readHacCache(userId, 'classwork:__default__', CLASSWORK_TTL_MS)
  const classes = (cached as { classes?: Array<{ name?: string; scores?: Array<{ name?: string; score?: unknown; dateDue?: string }> }> } | null)?.classes ?? []
  const today = now.toISOString().slice(0, 10)
  const until = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const out: Array<{ title: string; subject: string; dueDate: string; source: 'HAC' }> = []
  for (const c of classes) {
    for (const a of c.scores ?? []) {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((a.dateDue ?? '').trim())
      if (!m) continue
      const due = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
      const graded = a.score !== null && a.score !== undefined && String(a.score).trim() !== ''
      if (graded || due < today || due > until) continue
      out.push({ title: a.name ?? 'Assignment', subject: (c.name ?? '').replace(/^.*?\s{2,}/, '').trim(), dueDate: due, source: 'HAC' })
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 15)
}

// ── 9. get_profile ───────────────────────────────────────────────────────────
export async function getProfileTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    const profile = await prisma.profile.findUnique({
      where: { userId: ctx.userId },
      select: {
        gradeLevel: true,
        graduationYear: true,
        satScore: true,
        actScore: true,
        futureDecision: true,
      },
    })
    if (!profile) return unavailable('no_profile')
    return {
      gradeLevel: profile.gradeLevel,
      graduationYear: profile.graduationYear,
      satScore: profile.satScore,
      actScore: profile.actScore,
      collegeGoal: profile.futureDecision,
    }
  } catch (e) {
    logger.warn('tool_get_profile_failed', { error: e instanceof Error ? e.message : String(e) })
    return unavailable('fetch_error')
  }
}

// ── 10. get_college_list ─────────────────────────────────────────────────────
// Exactly the estimate the Colleges tab shows (services/collegeChances.ts).
export async function getCollegeListTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    const chances = await getCollegeChances(ctx.userId)
    if (!chances.length) return { available: false, reason: 'empty_list', suggestion: 'Add colleges in the Colleges tab.' }
    return {
      colleges: chances.map(c => ({ name: c.name, futurelyEstimate: c.score, label: c.label })),
      note: 'futurelyEstimate is the Colleges tab estimate (1–98) from the student\'s unweighted GPA and SAT; null means not enough data.',
    }
  } catch (e) {
    logger.warn('tool_get_college_list_failed', { error: e instanceof Error ? e.message : String(e) })
    return unavailable('fetch_error')
  }
}

// ── 11. get_college_insights ─────────────────────────────────────────────────
export async function getCollegeInsightsTool(ctx: ToolContext, college?: string): Promise<ToolResult> {
  try {
    const insightsRows = await prisma.collegeInsightsCache.findMany({
      where: {
        userId: ctx.userId,
        ...(college ? { collegeListItem: { name: { contains: college, mode: 'insensitive' } } } : {}),
      },
      select: {
        narrativeSummary: true,
        actionableSteps: true,
        collegeListItem: { select: { name: true } },
      },
      take: college ? 1 : 10,
    })

    if (!insightsRows.length) {
      return { available: false, reason: 'no_insights', suggestion: 'Visit the Colleges tab to generate AI insights for your schools.' }
    }

    // Attach the Colleges tab's current estimate. The summaries were written
    // when the insight was generated and may quote an older number.
    const chances = await getCollegeChances(ctx.userId)
    const byName = new Map(chances.map(c => [c.name, c]))
    return {
      note: 'Quote futurelyEstimate and label only. Never quote a percentage or chance from summary text — it may be out of date.',
      insights: insightsRows.map((row) => ({
        college: row.collegeListItem.name,
        futurelyEstimate: byName.get(row.collegeListItem.name)?.score ?? null,
        label: byName.get(row.collegeListItem.name)?.label ?? null,
        summary: row.narrativeSummary,
        // actionableSteps may be an array of strings or complex JSON
        steps: Array.isArray(row.actionableSteps)
          ? (row.actionableSteps as unknown[]).slice(0, 3)
          : [],
      })),
    }
  } catch (e) {
    logger.warn('tool_get_college_insights_failed', { error: e instanceof Error ? e.message : String(e) })
    return unavailable('fetch_error')
  }
}

// ── 12. get_counselor_recommendations ────────────────────────────────────────
export async function getCounselorRecommendationsTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    const [recs, actions] = await Promise.all([
      prisma.counselorCourseRecommendation.findMany({
        where: { studentId: ctx.userId },
        select: {
          courseName: true,
          courseCode: true,
          rationale: true,
          semester: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.counselorActionItem.findMany({
        where: { studentId: ctx.userId },
        select: {
          title: true,
          dueDate: true,
          completed: true,
        },
        orderBy: [{ completed: 'asc' }, { dueDate: 'asc' }],
        take: 10,
      }),
    ])

    return {
      courseRecommendations: recs.map((r) => ({
        courseName: r.courseName,
        courseCode: r.courseCode,
        rationale: r.rationale,
        semester: r.semester,
      })),
      actionItems: actions.map((a) => ({
        title: a.title,
        dueDate: a.dueDate ? a.dueDate.toISOString().slice(0, 10) : null,
        completed: a.completed,
      })),
    }
  } catch (e) {
    logger.warn('tool_get_counselor_recs_failed', { error: e instanceof Error ? e.message : String(e) })
    return unavailable('fetch_error')
  }
}

// ── 13. get_roadmap ──────────────────────────────────────────────────────────
export async function getRoadmapTool(ctx: ToolContext): Promise<ToolResult> {
  try {
    const core = await gatherRoadmapCore(ctx.userId)
    return {
      gradeLevel: core.gradeLevel,
      graduationYear: core.graduationYear,
      creditsCompleted: core.creditsCompleted,
      creditsRequired: core.creditsRequired,
      progressPercent: Math.round((core.creditsCompleted / core.creditsRequired) * 100),
      creditsByCategory: core.creditsByCategory,
      futureDecision: core.futureDecision,
    }
  } catch (e) {
    logger.warn('tool_get_roadmap_failed', { error: e instanceof Error ? e.message : String(e) })
    return unavailable('fetch_error')
  }
}

// ── 14. get_app_guide ────────────────────────────────────────────────────────
// Static text derived from the actual app routes under app/(app)/.
export function getAppGuideTool(): ToolResult {
  return {
    features: [
      {
        name: 'Dashboard',
        path: '/dashboard',
        description: 'Your home screen: today\'s summary, upcoming assignments, and quick AI chat.',
      },
      {
        name: 'AI Chat',
        path: '/ai',
        description: 'Chat with Futurely AI about your grades, college plans, study strategies, or anything academic. Saves your chat history across devices.',
      },
      {
        name: 'Grades — Overview',
        path: '/grades',
        description: 'Your current grade averages by class, pulled from your school portal.',
      },
      {
        name: 'Grades — Classwork',
        path: '/grades/classwork',
        description: 'Individual assignment scores and category weights for each class.',
      },
      {
        name: 'Grades — Report Card',
        path: '/grades/report-card',
        description: 'Official end-of-semester report card grades.',
      },
      {
        name: 'Grades — Progress Report',
        path: '/grades/progress',
        description: 'Mid-term progress report grades.',
      },
      {
        name: 'Grades — Transcript',
        path: '/grades/transcript',
        description: 'Full academic transcript with cumulative GPA, class rank, and semester-by-semester history.',
      },
      {
        name: 'Grades — Attendance',
        path: '/grades/attendance',
        description: 'Monthly attendance calendar showing absences, tardies, and excused days.',
      },
      {
        name: 'Grades — What-If',
        path: '/grades/what-if',
        description: 'Simulate what happens to your GPA if you get different grades.',
      },
      {
        name: 'Planner',
        path: '/planner',
        description: 'Track assignments and deadlines. Syncs with Canvas, Google Classroom, or your school portal.',
      },
      {
        name: 'Colleges',
        path: '/colleges',
        description: 'Build your college list, see AI-powered match predictions, and explore college fit.',
      },
      {
        name: 'Roadmap',
        path: '/roadmap',
        description: 'Your 4-year graduation plan: credits earned vs. required, subject-area breakdown, and course suggestions.',
      },
      {
        name: 'Settings — Connect School Portal',
        path: '/settings#portal',
        description: 'Link your HAC (Home Access Center) or PowerSchool account to sync grades automatically.',
      },
      {
        name: 'Settings — Profile',
        path: '/settings#profile',
        description: 'Set your grade level, graduation year, SAT/ACT scores, and college goal.',
      },
      {
        name: 'My Counselor',
        path: '/my-counselor',
        description: 'View course recommendations and action items from your school counselor.',
      },
    ],
  }
}
