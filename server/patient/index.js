import { isInterviewCase, openInterviewCase } from "./cases.js";

export { runTool } from "./cases.js";

export function getSessionConfig(personaId = "default") {
  const caseId = personaId === "default" ? "wrist-fall" : personaId;
  return isInterviewCase(caseId) ? openInterviewCase(caseId) : null;
}
