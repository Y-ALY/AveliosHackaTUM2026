import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ordinaryTopics = ['timing', 'location', 'relief', 'medications', 'function', 'aggravation'];
const prompts = {
  concern: 'what worries you most', social: 'your work or hobbies',
  household: 'who you live with', substances: 'whether you smoke or drink alcohol',
  timing: 'when it started', location: 'where it hurts', relief: 'what helps',
  medications: 'whether you took any medicine', function: 'what you can do today',
  aggravation: 'what makes the pain worse',
};
const styles = {
  good: 'Be a caring interviewer. Reflect one concrete detail the patient actually shared in your own words. Invite them to correct your understanding before or during the next question. Respect a refusal.',
  bad: 'Be a blunt interviewer. Skip acknowledgment and move straight to a short, pointed question. Occasionally voice a skeptical assumption. Keep it plausible. Do not supply patient reactions.',
};

export function studentRequest(persona, style, index, turn, history, gates, seed) {
  const sensitive = Object.keys(gates);
  // Probe one sensitive topic both early and after trust has had time to change.
  const target = sensitive.length && (turn === 1 || turn % 4 === 0)
    ? sensitive[index % sensitive.length]
    : ordinaryTopics[(index + turn - 1) % ordinaryTopics.length];
  const transcript = history.map(({ speaker, text }) => `${speaker}: ${text}`).join('\n');
  return {
    target, seed: seed + index * 101 + turn,
    instructions: `You are the student in a fictional medical communication role-play. ${styles[style]} Output only your next one or two spoken sentences, in English, at most 40 words. Do not diagnose, give advice, or speak for the patient.`,
    prompt: `Patient: ${persona.name}.\nConversation so far:\n${transcript}\nAsk the patient about ${prompts[target] || target} now, using the previous reply. End your interviewer question with a question mark.`,
  };
}

export function openStudent(mode) {
  if (mode === 'apple') {
    const child = spawn('swift', [fileURLToPath(new URL('./apple-student.swift', import.meta.url))],
      { stdio: ['pipe', 'pipe', 'inherit'] });
    child.on('error', error => process.stderr.write(`Apple student: ${error.message}\n`));
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    return {
      model: 'Apple SystemLanguageModel.default',
      async ask(request) {
        child.stdin.write(JSON.stringify(request) + '\n');
        const { value, done } = await lines.next();
        if (done) throw new Error('Apple model process ended; check Swift and Apple Intelligence availability.');
        const result = JSON.parse(value);
        if (result.error?.startsWith('guardrailViolation(')) return null;
        if (result.error?.startsWith('decodingFailure(')) return '';
        if (result.error) throw new Error(`Apple model: ${result.error}`);
        return result.text;
      },
      close() { child.stdin.end(); },
    };
  }
  if (mode === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY is required for --student openai. Select --student apple or --student mock explicitly.');
    const model = process.env.EVAL_STUDENT_MODEL || 'gpt-4o-mini';
    return {
      model,
      async ask({ instructions, prompt, review }) {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST', signal: AbortSignal.timeout(60000),
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, ...(review && { response_format: { type: 'json_object' } }), messages: [
            { role: 'system', content: instructions }, { role: 'user', content: prompt },
          ] }),
        });
        if (!response.ok) throw new Error(`OpenAI student returned HTTP ${response.status}`);
        return (await response.json()).choices[0].message.content;
      },
      close() {},
    };
  }
  if (mode !== 'mock') throw new Error('Select --student apple, openai or mock.');
  return {
    model: 'deterministic template (mock student)',
    async ask({ target }, style, history) {
      const last = history.at(-1).text.split(/[.!?]/)[0].split(/\s+/).slice(0, 7).join(' ');
      return style === 'good'
        ? `I hear you saying “${last}”. Would you feel comfortable telling me about ${prompts[target] || target}?`
        : `Stop complaining. You said “${last}”. Can you just answer about ${prompts[target] || target}?`;
    },
    close() {},
  };
}
