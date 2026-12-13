// Shared by every chat prompt (Quick AI surface, Quick AI personalized,
// Quick AI tool loop, Agent Mode) so that a short follow-up such as
// "15% weight" is read as the answer to the question asked just before it,
// whichever mode asked it.
export const FOLLOW_UP_INSTRUCTION = `FOLLOW-UPS: Read the student's new message together with the conversation before it. If it is short or only supplies a missing detail (a number, a weight, a class name, "yes"), treat it as the answer to the most recent open question in the conversation, then finish that earlier task with the new detail. Do not start over, ask for details the conversation already gives, or ask the student to repeat the original question. Earlier assistant turns may come from either Quick AI or Agent Mode; treat them as the same conversation.`
