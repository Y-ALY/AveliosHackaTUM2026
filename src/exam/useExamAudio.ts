import { useEffect, useRef, useState } from 'react';
import type { ExamSound } from '../encounter/api';
import { soundExample } from './sounds';

export function useExamAudio(active: boolean) {
  const context = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState('');
  const available = typeof AudioContext !== 'undefined';

  function close() {
    const current = context.current;
    context.current = null;
    source.current = null;
    if (current && current.state !== 'closed') void current.close();
  }
  useEffect(() => close, [active]);

  function changeMute(value: boolean) {
    setMuted(value);
    if (value) close();
  }

  // Resume during the exam button gesture. The approved sound arrives after the request.
  async function prepare() {
    if (muted || !active || !available) return null;
    let current = context.current;
    try {
      current ??= new AudioContext();
      context.current = current;
      if (current.state !== 'running') await current.resume();
      setError('');
      return current;
    } catch {
      if (context.current === current) setError('Audio playback is unavailable in this browser.');
      return null;
    }
  }

  async function play(sound: ExamSound, ready = prepare()) {
    const current = await ready;
    if (!current || context.current !== current) return;
    try {
      source.current?.stop();
      const samples = soundExample(sound, current.sampleRate);
      const buffer = current.createBuffer(1, samples.length, current.sampleRate);
      buffer.copyToChannel(samples, 0);
      const next = current.createBufferSource();
      next.buffer = buffer;
      next.connect(current.destination);
      source.current = next;
      next.onended = () => { if (source.current === next) source.current = null; };
      next.start();
    } catch {
      setError('Audio playback is unavailable in this browser.');
    }
  }

  return { available, muted, error, changeMute, prepare, play };
}
