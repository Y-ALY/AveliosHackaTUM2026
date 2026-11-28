import { validTrustRating, type TrustInput, type TrustRating } from "../../shared/trust.js";

export async function requestTrustScore(input: TrustInput): Promise<TrustRating> {
  const response = await fetch("/api/trust", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input), priority: "low", signal: AbortSignal.timeout(7500),
  });
  if (!response.ok) throw new Error("Trust scorer unavailable");
  const result = await response.json();
  const source = result?.source;
  if (!validTrustRating(result) || result.exchangeId !== input.exchangeId || (source !== "model" && source !== "mock")) {
    throw new Error("Invalid trust rating");
  }
  return { ...result, source };
}
