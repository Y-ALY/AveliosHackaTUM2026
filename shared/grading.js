// The overall grade follows from the rubric points; the teacher never picks it by hand.
// backend/teaching_review.py applies the same bands from grading.json, so the list and the review agree.
import grading from "./grading.json" with { type: "json" };

export const GRADE_BANDS = grading.bands;
export const GRADE_CRITERIA = grading.criteria;
export const MAX_PER_CRITERION = grading.max_score_per_criterion;
export const MAX_POINTS = GRADE_CRITERIA.length * MAX_PER_CRITERION;

/**
 * Overall grade for a set of rubric scores. Returns null until every criterion is scored.
 * penalty: points to deduct before banding. Reserved for the penalty feature; 0 until it lands.
 */
export function overallGrade(scores, penalty = 0) {
  const values = GRADE_CRITERIA.map(key => scores?.[key]).filter(value => typeof value === "number");
  if (values.length < GRADE_CRITERIA.length) return null;
  const raw = values.reduce((total, value) => total + value, 0);
  const points = Math.max(0, raw - penalty);
  const band = bandRanges().find(item => points >= item.min) ?? GRADE_BANDS[GRADE_BANDS.length - 1];
  return { rating: band.rating, label: band.label, points, raw, penalty, max: MAX_POINTS, percent: Math.round((points / MAX_POINTS) * 100) };
}

/** The point range of each band, best first: the lowest total that reaches it up to the one below the next band. */
export function bandRanges() {
  const lowest = band => Math.ceil((band.min_percent * MAX_POINTS) / 100);
  return GRADE_BANDS.map((band, index) => ({
    ...band, min: lowest(band), max: index ? lowest(GRADE_BANDS[index - 1]) - 1 : MAX_POINTS,
  }));
}
