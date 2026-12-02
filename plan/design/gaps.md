# Throughline: what the mock still misses, and where each piece goes

Source: code inventory of the live web app (Dec 1). Mock = plan/design/web-directions.html, v7 (Light and Navy).
Rule for every item: it must exist in the live app or backend today, unless marked NEW.

## Shell (every screen)

| Missing | Where it goes in Throughline | Notes |
|---|---|---|
| Notifications bell (12 types, mark all read) | Nav, left of the gear. Dot when unread. Opens a panel under the bar like the avatar menu | `/api/notifications` |
| AI Chat page entry | Floating AI button opens the side panel; panel header has "Open full chat" to `/ai` | keeps the nav to 4 items |
| Sign out | Avatar menu (already in the mock) | done |
| Sync problems: data failed, portal down, not connected | One thin banner under the nav, same width as the page: amber "Some grades didn't load. Re-sync", or "Connect your school account" with a button | replaces 3 modals; reuses `/grades/sync-status` |
| Test account banner, update popup, Canvas token expired | Same banner slot, one at a time, most urgent first | |

## Today

| Missing | Where it goes | Notes |
|---|---|---|
| GPA (unweighted and weighted, hide toggle, opens What-If) | First KPI card. Big weighted number, unweighted under it, eye icon top right next to the arrow | five KPI cards: GPA, Due today, Due this week, Pending, Streak |
| Due today count | Its own KPI card; the list below stays "Due this week" with today's items on top | `me.assignments` |
| Courses this semester | Drops from the KPI row; becomes the subline on the GPA card ("6 courses, Fall 2026") | rarely changes |
| Quick access (Grades, Attendance, Transcript, Report Card) | Not a card grid. The Classes panel header gets four text links: Grades, Attendance, Transcript, Report card | avoids the icon-card grid the owner dislikes |
| Streak milestone popup (3 to 100 days) | Small centred card that rises in when a milestone is hit, with the milestone name, then fades | motion skill applies |
| Streak data | Show from backend `loginStreak` and `lastCoinClaim`, not localStorage | build note |

## Classes (Grade Portal)

Tabs: Grades, What-If, Reports, Schedule, Attendance, Transcript, Teachers.

| Tab | Content | API |
|---|---|---|
| Grades | Existing table and expandable rows, plus a grading period picker next to the tabs. Fix the empty band: teacher and Ask cards move under the table when expanded | `/grades/classwork?period` |
| What-If | Full page: weighted/unweighted switch, one row per class with level (Regular, Pre-AP, AP, Dual) and average input, live "current to simulated" GPA at the top, Clear all | `/grades/gpa`, `/grades/classwork` |
| Reports | Two sub-switches: Report card (period buttons, "Not released" greyed) and Progress (date chips, interim grades per class) | `/grades/report-card`, `/grades/progress-report` |
| Schedule | Semester 1/2 switch, period table drawn as a day timeline: period, time, class colour bar, teacher, room | `/grades/schedule` |
| Attendance | Four count tiles (Unexcused, Tardy, Excused, Other) and a month calendar with coloured day dots, prev/next | `/grades/attendance` |
| Transcript | Weighted GPA, unweighted GPA, class rank, quartile as a 4-number strip, then courses grouped by school year | `/grades/transcript` |
| Teachers | One row per teacher: name, classes with colour bars, room, Email button | `/grades/contact-teachers` |
| Canvas, ClassLink | Not tabs. Live in Settings as connections; Canvas assignments already flow into Plan | |
| Ask AI about my grades | Floating AI button opens with grades context; per-class "Ask about this class" stays | |

## Plan

| Missing | Where it goes |
|---|---|
| List view grouped Overdue, Today, Tomorrow, This week, Later, Completed | The existing Agenda view becomes this list |
| AI Sorted priority, High/Medium/Low | A "Sort by priority" toggle in the header; priority shown as a small flag icon plus word only on High, not a pill on every card |
| AI Study Plan (generate, regenerate, hide) | Right rail card "Study plan" with Generate; generated blocks appear as dashed suggestions on the week grid until accepted |
| New task form | "Add task" opens a side sheet: name, class, start date, due date, time |
| Complete, delete, reschedule by drag | Checkbox on each card, delete in the card's detail popover, drag in Week and Month |
| Canvas connect and sync | Header shows "Canvas, synced 2h ago" with a menu; full setup lives in Settings |
| Timed study sessions | NEW. Backend has no scheduled blocks; until it does, the time grid shows only AI study plan suggestions |

## My Future (not drawn yet)

Tabs: Roadmap, Colleges.

| Piece | How it shows |
|---|---|
| Graduation progress ring, class of year | Big ring at the left of a header band, "62% toward graduation, Class of 2027" |
| Weighted and unweighted GPA | Two numbers beside the ring |
| Credits by category | Horizontal bars per category (English, Math, Science...) with earned/required |
| 4-year timeline with AI goals | The Throughline itself, full width and tall: 9th to 12th as stations, each with its goal text; current year expanded with this semester's milestones and next actions |
| Colleges stats strip (GPA, SAT, colleges added) | Strip at the top of the Colleges tab; "Add your SAT in Settings" if missing |
| College search | Search field with dropdown results: name, city, score, Add |
| Saved colleges | Cards with likelihood bar, score out of 100, remove |
| College insights | Card expands in place: narrative, action steps with priority, "generated 2h ago" |
| Ask AI about my plan | Floating AI button with roadmap context |

## AI Chat (full page)

History sidebar (7 day auto-delete note), "How can I help you today?" with the five suggested prompts, messages, agent "Needs approval" confirm card, Agent badge. Same white panels on the chosen theme.

## Settings

Left index, one column of sections: Profile, Academic info (SAT, ACT, future plan), School portal (connected status, re-sync, disconnect, connect flow), Canvas, Appearance (theme Light/Navy, reduce motion, hide GPA, idle logout, grade colours), AI check-ins (consent), Support, Changelog, Danger zone (delete account).

## Build notes (not design)

- Streak should come from the backend so it survives a new device.
- "Change since Nov 13" needs a diff between two progress reports; data exists, logic does not.
- Hidden features (Classroom, Study Sets, Play, Feed, Marketplace, My Counselor) stay out of scope.
