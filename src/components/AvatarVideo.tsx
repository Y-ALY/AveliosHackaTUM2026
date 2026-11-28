import { useLayoutEffect, useRef } from 'react';
import type { AvatarSession } from '../avatar/useAvatarSession';
import './AvatarVideo.css';

/**
 * The video patient, laid over the 3D patient in the same place. The 3D patient stays underneath as the poster:
 * the video fades in only once a frame is painted, and fades out again on any pause or failure.
 */
export default function AvatarVideo({ session }: { session: AvatarSession }) {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = frame.current;
    const { video, audio } = session;
    if (!container || !video || !audio) return;
    // The elements belong to the session, so the stream survives this view unmounting.
    container.append(video, audio);
    return () => { video.remove(); audio.remove(); };
  }, [session.video, session.audio]);
  return <div ref={frame} className="avatar-layer" data-showing={session.showing} aria-hidden="true" />;
}
