export const REVIEW_DATASET = "e002-doda-assisted-review-v1";
export const CRITERIA = [
  "transliteration",
  "english_translation",
  "french_translation",
];
export const DECISIONS = ["accept", "reject"];

export function reviewDecisionQuestions(questions) {
  return questions.filter((question) => CRITERIA.includes(question.name));
}

export function overallDecision(questions) {
  const values = questions.map((question) => question.answer.valuesAnswered);
  if (values.includes("needs_edit")) return "needs_edit";
  if (
    values.length !== CRITERIA.length ||
    !values.every((value) => DECISIONS.includes(value))
  )
    return null;
  return values.includes("reject") ? "reject" : "accept";
}

export function setOverallDecision(questions, decision) {
  if (!DECISIONS.includes(decision)) return;
  questions.forEach((question) => {
    question.answer.values.forEach((option) => {
      option.isSelected = option.value === decision;
    });
  });
}
