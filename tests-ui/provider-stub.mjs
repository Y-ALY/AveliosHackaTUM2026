// Playwright-only provider replacement. The real case service and Express handlers still run.
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, init) => {
  const target = new URL(url);
  if (target.origin !== 'https://api.openai.com') return realFetch(url, init);

  const body = JSON.parse(init.body);
  if (target.pathname.endsWith('/realtime/client_secrets')) {
    if (body.session.type !== 'transcription' || body.session.audio.input.turn_detection.create_response !== false) {
      return Response.json({ error: 'Invalid transcription configuration' }, { status: 422 });
    }
    return Response.json({ value: 'ephemeral-test-value', expires_at: Math.floor(Date.now() / 1000) + 60 });
  }
  if (target.pathname.endsWith('/chat/completions')) {
    const input = JSON.parse(body.messages[1].content);
    const classify = body.response_format.json_schema.name === 'encounter_intents';
    const intents = /hurt there/i.test(input.text) ? [{ topic: 'selected-spot', exam_event_id: null }]
      : /how much did that hurt/i.test(input.text) ? [{ topic: 'exam-rating', exam_event_id: input.pinnedExam }]
        : /hand out/i.test(input.text) ? [{ topic: 'mechanism', exam_event_id: null }]
          : [{ topic: 'uncertain', exam_event_id: null }];
    return Response.json({ choices: [{ message: { content: JSON.stringify(classify ? { intents } : {
      exchangeId: input.exchangeId, delta: 0, reason: 'Provider stub trust score',
      feedbackFlag: null, feedbackExchangeId: null, studentQuote: '', patientQuote: '',
    }) } }] });
  }
  if (target.pathname.endsWith('/audio/speech')) {
    // The audio shim captures these bytes to assert the exact input and delivery instructions.
    return new Response(JSON.stringify({ input: body.input, instructions: body.instructions, voice: body.voice }));
  }
  throw new Error(`Unexpected provider path in test: ${target.pathname}`);
};
