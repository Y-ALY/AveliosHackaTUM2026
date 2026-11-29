// Playwright-only provider replacement. The real case service and Express handlers still run.
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, init) => {
  const target = new URL(url instanceof Request ? url.url : url);
  if (target.origin === 'https://mcp.notion.com') {
    const { notionProvider } = await import('./notion-provider.mjs');
    return notionProvider(url, init);
  }
  if (process.env.VOICE_PROVIDER === 'local') {
    if (!['127.0.0.1', 'localhost'].includes(target.hostname)) throw new Error('Local voice attempted an outbound request');
    return realFetch(url, init);
  }
  if (target.origin === 'https://generativelanguage.googleapis.com') {
    const body = JSON.parse(init.body);
    const reply = part => Response.json({ candidates: [{ content: { parts: [part] } }] });
    const prompt = body.contents[0].parts[0];
    if (prompt.inlineData) {
      const audio = Buffer.from(prompt.inlineData.data, 'base64');
      if (prompt.inlineData.mimeType !== 'audio/wav' || audio.toString('ascii', 0, 4) !== 'RIFF'
        || audio.length <= 44 || !audio.subarray(44).some(sample => sample !== 0)) {
        return Response.json({ error: 'Expected a nonempty WAV recording' }, { status: 422 });
      }
      return reply({ text: JSON.stringify({ text: 'What were you doing just before you put your hand out?' }) });
    }
    if (body.generationConfig.responseModalities?.includes('AUDIO')) {
      if (!prompt.speechMetadata?.style || prompt.text.includes('Speak the following line')) {
        return Response.json({ error: 'Expected a patient line with separate delivery instructions' }, { status: 422 });
      }
      const pcm = Buffer.alloc(4800);
      return reply({ inlineData: { mimeType: 'audio/L16; rate=24000', data: pcm.toString('base64') } });
    }
    const input = JSON.parse(prompt.text);
    const output = body.generationConfig.responseJsonSchema.properties.intents
      ? { intents: [{ topic: 'mechanism', exam_event_id: null }] }
      : { exchangeId: input.exchangeId, delta: 0, reason: 'Provider stub trust score',
          feedbackFlag: null, feedbackExchangeId: null, studentQuote: '', patientQuote: '' };
    return reply({ text: JSON.stringify(output) });
  }
  if (target.origin !== 'https://api.openai.com') return realFetch(url, init);

  const body = JSON.parse(init.body);
  if (target.pathname.endsWith('/realtime/client_secrets')) {
    const detection = body.session.audio?.input?.turn_detection;
    if (body.session.type !== 'transcription' || (detection !== null && detection?.create_response !== false)) {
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
