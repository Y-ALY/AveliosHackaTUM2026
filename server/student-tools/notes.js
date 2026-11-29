import express from 'express';
import { isLoopback, normalizeBaseUrl } from '../../shared/ai-endpoint.js';
import { modelNotePoints, noteLines, noteMessages, notesRoute, readNoteJSON } from '../../shared/student-notes.js';

export function installStudentNotes(app) {
  app.post(notesRoute, express.json({ limit: '384kb' }), async (req, res) => {
    if (!req.body || Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, 'lines')) return res.sendStatus(400);
    let lines;
    try { lines = noteLines(req.body.lines); } catch (error) {
      return res.sendStatus(error instanceof RangeError ? 413 : 400);
    }

    const evaluation = process.env.EVALUATION_PROVIDER === 'ollama';
    const dialogue = !process.env.PATIENT_DIALOGUE_PROVIDER || process.env.PATIENT_DIALOGUE_PROVIDER === 'ollama';
    const model = (evaluation && process.env.EVALUATION_MODEL) || (dialogue && process.env.PATIENT_DIALOGUE_MODEL) || 'qwen2.5:3b';
    const base = (evaluation && process.env.EVALUATION_URL) || (dialogue && process.env.PATIENT_DIALOGUE_URL) || 'http://127.0.0.1:11434';
    const root = normalizeBaseUrl(base);
    if (!root || !isLoopback(new URL(root).hostname)) return res.sendStatus(503);
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(85000)]);
    const options = { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error', signal };
    try {
      // A loopback Ollama daemon can serve cloud-backed aliases. Check before sending dialogue.
      const show = await fetch(root + '/api/show', { ...options, body: JSON.stringify({ model }) });
      if (!show.ok) {
        void show.body?.cancel().catch(() => {});
        return res.sendStatus(show.status === 404 ? 404 : 503);
      }
      const info = await readNoteJSON(show, 1024 * 1024);
      if (!info?.details?.format || info.remote_model || info.remote_host) return res.sendStatus(503);

      const response = await fetch(root + '/api/chat', { ...options, body: JSON.stringify({
        model, messages: noteMessages(lines), format: 'json', stream: false, think: false, truncate: false, shift: false,
        options: { temperature: 0, num_ctx: 16384, num_predict: 2048 },
      }) });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return res.sendStatus([400, 413].includes(response.status) ? 413 : 503);
      }
      try {
        const points = modelNotePoints('ollama', await readNoteJSON(response), lines.length);
        return res.json({ points });
      } catch {
        signal.throwIfAborted();
        return res.sendStatus(422);
      }
    } catch {
      if (!controller.signal.aborted) return res.sendStatus(signal.aborted ? 504 : 503);
    }
  }, (error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 400));
}
