# DRAFT — Futurely AI chat data disclosure (for owner review, not live)

Status: draft. Nothing here is in the app. The new lookups stay demo-only (`AI_CHAT_TOOLS=demo`) until this is approved.

> Before approving: the "training" sentence in part 2 is only true with a **paid** Gemini API key.
> On Google's free (unpaid) Gemini API tier, Google may use prompts and responses to improve its products, and humans may review them.
> With a free key, that sentence and the existing promise on Settings > AI Features ("never used to train AI models") are not accurate.

---

## 1. Line under the chat title (replaces app/(app)/ai/page.tsx:408)

Current:
> Reads your classes, grades and upcoming deadlines {sync}. It can be wrong, so check a number before you act on it.

Proposed:
> Looks up your grades, schedule, college list and plans when you ask {sync}. It can be wrong, so check a number before you act on it. [What it can see]

("What it can see" opens part 2.)

---

## 2. "What Futurely AI can see" (sheet or modal, linked from the line above)

**What Futurely AI can see**

When you ask about yourself, Futurely AI looks up only what your question needs, and only from your own account:

- Your grades for any grading period, report cards, progress reports, transcript, GPA and class rank
- Your attendance
- Your assignments and due dates
- Your college list and the admission chances Futurely shows you
- Your course roadmap, graduation progress, and the course recommendations and to-dos your counselor gave you
- Your grade level, graduation year, test scores and college goal

If you ask about a grading period Futurely hasn't loaded yet, it gets it once from your school portal using the connection you already set up, then saves it.

**What it never sees:** other students' information, your counselor's private notes, your portal password, or your parent's information.

**Where your question goes:** to write an answer, your question and the records it looked up are sent to Google's Gemini AI service. Google doesn't use them to train its AI models, and neither does Futurely. *(Only with a paid key — see the note at the top.)*

**Every lookup is recorded** in Futurely's access log, as required for student records.

**Under 13:** Futurely AI can look up your information only after a parent or guardian approves it in the Parent Portal. Until then it answers general questions only.

You can always see the same information yourself in the Grades, Colleges and Planner tabs.
