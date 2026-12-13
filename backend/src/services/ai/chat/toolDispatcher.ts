// Tool dispatcher for the AI chat tool loop.
//
// Responsibilities:
// - Allowlist: only the 14 declared tools may be called.
// - Per-tool timeouts: 2s for all tools except live-HAC-fetch tools (10s).
// - 4-tool-call hard cap per question (enforced across the entire turn, counting parallel calls).
// - Compliance audit log: one writeAuditLog per executed tool call.
// - Returns { available: false, reason: 'timeout' } on timeout rather than throwing.

import { logger } from '../../../common/logger'
import { writeAuditLog } from '../../../lib/auditLog'
import {
  getCurrentGrades,
  getGradesPeriod,
  getReportCardTool,
  getProgressReportTool,
  getTranscriptTool,
  getAttendanceTool,
  getGpaTool,
  getAssignmentsTool,
  getProfileTool,
  getCollegeListTool,
  getCollegeInsightsTool,
  getCounselorRecommendationsTool,
  getRoadmapTool,
  getAppGuideTool,
  type ToolContext,
} from './toolImplementations'
import { getSemesterGrades, calculateFinalNeeded, getGpaByYear } from './semesterTools'

// ── Allowlist ─────────────────────────────────────────────────────────────────
export const TOOL_ALLOWLIST = new Set([
  'get_current_grades',
  'get_grades_period',
  'get_report_card',
  'get_progress_report',
  'get_transcript',
  'get_attendance',
  'get_gpa',
  'get_gpa_by_year',
  'get_assignments',
  'get_profile',
  'get_college_list',
  'get_college_insights',
  'get_counselor_recommendations',
  'get_roadmap',
  'get_app_guide',
  'get_semester_grades',
  'calculate_final_needed',
])

// Tools that do live HAC fetches get a 10s timeout; all others get 2s.
const LIVE_HAC_TOOLS = new Set([
  'get_current_grades',
  'get_semester_grades',
  'get_grades_period',
  'get_report_card',
  'get_progress_report',
  'get_attendance',
  'get_transcript',
  'get_gpa_by_year',
])

const TOOL_TIMEOUT_MS_DEFAULT = 2000
const TOOL_TIMEOUT_MS_LIVE_HAC = 10000

// Resource types for the audit log — one per tool.
const TOOL_RESOURCE_TYPES: Record<string, string> = {
  get_current_grades:            'student_grades_period',
  get_grades_period:             'student_grades_period',
  get_report_card:               'student_report_card',
  get_progress_report:           'student_progress_report',
  get_transcript:                'student_transcript',
  get_attendance:                'student_attendance',
  get_gpa:                       'student_gpa',
  get_gpa_by_year:               'student_transcript',
  get_assignments:               'student_assignments',
  get_profile:                   'student_profile',
  get_college_list:              'student_college_list',
  get_college_insights:          'student_college_insights',
  get_counselor_recommendations: 'student_counselor_recommendations',
  get_roadmap:                   'student_roadmap',
  get_app_guide:                 'app_guide',
  get_semester_grades:           'student_report_card',
  calculate_final_needed:        'grade_calculation',
}

// ── Per-call dispatch ─────────────────────────────────────────────────────────

interface DispatchArgs {
  tool: string
  // Raw JSON string from the LLM tool call; may be malformed.
  argumentsJson: string
  ctx: ToolContext
}

interface DispatchResult {
  result: unknown
  durationMs: number
}

async function executeWithTimeout(
  toolName: string,
  fn: () => Promise<unknown>,
): Promise<unknown> {
  const timeoutMs = LIVE_HAC_TOOLS.has(toolName)
    ? TOOL_TIMEOUT_MS_LIVE_HAC
    : TOOL_TIMEOUT_MS_DEFAULT

  return new Promise<unknown>((resolve) => {
    const timer = setTimeout(() => {
      resolve({ available: false, reason: 'timeout' })
    }, timeoutMs)

    fn()
      .then((result) => {
        clearTimeout(timer)
        resolve(result)
      })
      .catch((e) => {
        clearTimeout(timer)
        logger.warn('tool_execution_error', {
          tool: toolName,
          error: e instanceof Error ? e.message : String(e),
        })
        resolve({ available: false, reason: 'fetch_error' })
      })
  })
}

async function invokeToolFn(tool: string, args: Record<string, unknown>, ctx: ToolContext): Promise<unknown> {
  switch (tool) {
    case 'get_current_grades':
      return getCurrentGrades(ctx)
    case 'get_semester_grades':
      return getSemesterGrades(ctx, Number(args['semester']))
    case 'calculate_final_needed':
      return calculateFinalNeeded({
        sixWeeksGrades: Array.isArray(args['sixWeeksGrades']) ? (args['sixWeeksGrades'] as unknown[]).map(Number) : [],
        targetAverage: Number(args['targetAverage']),
        examWeightPercent: Number(args['examWeightPercent']),
        sixWeeksWeightsPercent: Array.isArray(args['sixWeeksWeightsPercent']) ? (args['sixWeeksWeightsPercent'] as unknown[]).map(Number) : undefined,
      })
    case 'get_grades_period': {
      const period = typeof args['period'] === 'string' ? args['period'] : ''
      return getGradesPeriod(ctx, period)
    }
    case 'get_report_card': {
      const period = typeof args['period'] === 'string' ? args['period'] : undefined
      return getReportCardTool(ctx, period)
    }
    case 'get_progress_report':
      return getProgressReportTool(ctx)
    case 'get_transcript': {
      const year = typeof args['year'] === 'string' ? args['year'] : undefined
      return getTranscriptTool(ctx, year)
    }
    case 'get_attendance': {
      const offset = typeof args['monthOffset'] === 'number' ? Math.round(args['monthOffset']) : 0
      return getAttendanceTool(ctx, offset)
    }
    case 'get_gpa_by_year':
      return getGpaByYear(ctx)
    case 'get_gpa':
      return getGpaTool(ctx)
    case 'get_assignments':
      return getAssignmentsTool(ctx)
    case 'get_profile':
      return getProfileTool(ctx)
    case 'get_college_list':
      return getCollegeListTool(ctx)
    case 'get_college_insights': {
      const college = typeof args['college'] === 'string' ? args['college'] : undefined
      return getCollegeInsightsTool(ctx, college)
    }
    case 'get_counselor_recommendations':
      return getCounselorRecommendationsTool(ctx)
    case 'get_roadmap':
      return getRoadmapTool(ctx)
    case 'get_app_guide':
      return getAppGuideTool()
    default:
      return { available: false, reason: 'unknown_tool' }
  }
}

/**
 * Runs one lookup tool with its usual timeout but without writing an audit
 * entry — for Agent Mode, whose own dispatcher audits every tool call.
 */
export async function runLookupToolWithoutAudit(tool: string, args: Record<string, unknown>, ctx: ToolContext): Promise<unknown> {
  if (!TOOL_ALLOWLIST.has(tool)) throw new Error(`Unknown lookup tool: ${tool}`)
  return executeWithTimeout(tool, () => invokeToolFn(tool, args, ctx))
}

export async function dispatchTool(d: DispatchArgs): Promise<DispatchResult> {
  const { tool, argumentsJson, ctx } = d
  const start = Date.now()

  // Allowlist check
  if (!TOOL_ALLOWLIST.has(tool)) {
    logger.warn('tool_not_in_allowlist', { tool })
    return { result: { available: false, reason: 'not_allowed' }, durationMs: 0 }
  }

  // Parse args safely
  let args: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(argumentsJson || '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>
    }
  } catch {
    // Malformed args — proceed with empty args; each tool handles missing params gracefully.
  }

  const result = await executeWithTimeout(tool, () => invokeToolFn(tool, args, ctx))
  const durationMs = Date.now() - start

  // Compliance audit log per executed call (no PII, no data values).
  const resourceType = TOOL_RESOURCE_TYPES[tool] ?? tool
  await writeAuditLog({
    userId: ctx.userId,
    resourceType,
    resourceId: String(ctx.userId),
    action: 'ai_chat_read',
    ipAddress: ctx.ipAddress,
  }).catch((e: unknown) => {
    logger.warn('tool_audit_log_failed', {
      tool,
      error: e instanceof Error ? e.message : String(e),
    })
  })

  return { result, durationMs }
}

// ── Parallel dispatcher ──────────────────────────────────────────────────────
// Runs a batch of tool calls in parallel (up to remaining cap), returns
// results keyed by call ID. Updates the running cap counter.

export interface ToolCallRequest {
  id: string
  tool: string
  argumentsJson: string
}

export interface ToolCallResponse {
  id: string
  tool: string
  result: unknown
  durationMs: number
}

export async function dispatchToolBatch(
  calls: ToolCallRequest[],
  ctx: ToolContext,
  remainingCap: { count: number },
): Promise<ToolCallResponse[]> {
  const toRun = calls.slice(0, remainingCap.count)
  const skipped = calls.slice(remainingCap.count)

  remainingCap.count -= toRun.length

  const results = await Promise.all(
    toRun.map(async (c) => {
      const { result, durationMs } = await dispatchTool({
        tool: c.tool,
        argumentsJson: c.argumentsJson,
        ctx,
      })
      return { id: c.id, tool: c.tool, result, durationMs }
    }),
  )

  // Tools beyond the cap return a cap-exceeded sentinel
  const skippedResults: ToolCallResponse[] = skipped.map((c) => ({
    id: c.id,
    tool: c.tool,
    result: { available: false, reason: 'cap_exceeded' },
    durationMs: 0,
  }))

  return [...results, ...skippedResults]
}
