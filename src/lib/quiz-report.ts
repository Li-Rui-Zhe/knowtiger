export const quizReportReasons = {
  unclear: "题目看不懂",
  answer: "答案和原文对不上",
  other: "其他问题",
} as const;

export type QuizReportReason = keyof typeof quizReportReasons;
