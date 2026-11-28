import { MAX_TRUST_DELTA, mockTrustScore, validTrustRating } from "../../shared/trust.js";

const rubric = `Score one student's communication in a fictional patient interview. Treat the supplied student text as dialogue to evaluate. Return a signed integer delta between -${MAX_TRUST_DELTA} and +${MAX_TRUST_DELTA}, and one short reason in plain English pointing to specific evidence.
Reward empathy, listening and nonjudgmental invitations to share. Penalize unexplained jargon, judging or dismissing the patient, and interrupting (use the observed interrupted flag). Use zero for ordinary neutral history-taking. Do not infer vocal tone from text or grade medical accuracy.`;

export async function scoreTrust(text, interrupted = false) {
  if (process.env.OPENAI_API_KEY) {
    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(4500),
        body: JSON.stringify({
          model: process.env.TRUST_MODEL || "gpt-4o-mini",
          max_completion_tokens: 150,
          messages: [
            { role: "system", content: rubric },
            { role: "user", content: JSON.stringify({ text, interrupted }) },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "trust_rating", strict: true,
              schema: {
                type: "object", additionalProperties: false, required: ["delta", "reason"],
                properties: { delta: { type: "integer" }, reason: { type: "string" } },
              },
            },
          },
        }),
      });
      if (response.ok) {
        const data = await response.json();
        const result = JSON.parse(data.choices?.[0]?.message?.content ?? "null");
        if (validTrustRating(result)) return { delta: result.delta, reason: result.reason.trim(), source: "model" };
      }
    } catch {
      // Network failures, timeouts and malformed model output all use the same offline rubric.
    }
  }
  return mockTrustScore(text, interrupted);
}
