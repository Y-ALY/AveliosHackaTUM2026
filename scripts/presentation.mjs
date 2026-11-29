// Backend settings for the single-laptop presentation. Model IDs can be changed
// independently of the local development providers in the same .env file.
export function presentationSettings(env) {
  const port = (name, fallback) => {
    const value = env[name] || fallback;
    if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
      throw new Error(`Set ${name} to a valid local port number.`);
    }
    return value;
  };
  const model = (name, fallback) => {
    const value = env[name]?.trim() || fallback;
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(value) || /qwen|ollama|^sk-/i.test(value)) {
      throw new Error(`Set ${name} to an OpenAI model ID for the presentation.`);
    }
    return value;
  };
  const dialogue = model('DIALOGUE_MODEL', 'gpt-4o-mini');
  const assessment = model('TRUST_MODEL', 'gpt-4o-mini');
  const casePort = port('CASE_PORT', '8000');
  return {
    PORT: port('PORT', '3001'), WEB_PORT: port('WEB_PORT', '5173'), CASE_PORT: casePort,
    AVELIOS_CASE_API_URL: `http://127.0.0.1:${casePort}`,
    PRESENTATION_MODE: 'openai',
    VOICE_PROVIDER: 'openai',
    TRANSCRIBE_MODEL: model('TRANSCRIBE_MODEL', 'gpt-4o-mini-transcribe'),
    SPEECH_MODEL: model('SPEECH_MODEL', 'gpt-4o-mini-tts'),
    DIALOGUE_MODEL: dialogue,
    TRUST_MODEL: assessment,
    PATIENT_DIALOGUE_MODEL: dialogue,
    EVALUATION_MODEL: assessment,
    PATIENT_LLM_MODEL: '',
    PATIENT_LLM_BASE_URL: '',
    PATIENT_LLM_API_KEY: '',
    PREPARE_SPEECH: '0',
  };
}
