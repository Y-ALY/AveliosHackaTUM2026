import { useEffect, useLayoutEffect, useRef } from 'react';
import { keyGreen } from '../avatar/chromaKey.js';
import type { AvatarSession } from '../avatar/useAvatarSession';
import './AvatarVideo.css';

/**
 * The video patient, laid over the 3D patient in the same place. The 3D patient stays underneath as the poster:
 * the video fades in only once a frame is painted, and fades out again on any pause or failure. A keyed video is
 * drawn with its green screen removed, so the patient stands in the exam room like the 3D patient did.
 */
export default function AvatarVideo({ session }: { session: AvatarSession }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const container = frame.current;
    const { video, audio } = session;
    if (!container || !video || !audio) return;
    // The elements belong to the session, so the stream survives this view unmounting.
    container.append(video, audio);
    return () => { video.remove(); audio.remove(); };
  }, [session.video, session.audio]);

  // Key each new video frame onto the canvas.
  useEffect(() => {
    const video = session.video;
    const output = canvas.current;
    const context = output?.getContext('2d', { willReadFrequently: true });
    if (!session.keyed || !video || !output || !context) return;
    let handle = 0;
    let stopped = false;
    const frames = typeof video.requestVideoFrameCallback === 'function';
    const draw = () => {
      if (stopped) return;
      const { videoWidth: width, videoHeight: height } = video;
      if (width && height) {
        if (output.width !== width || output.height !== height) { output.width = width; output.height = height; }
        context.drawImage(video, 0, 0, width, height);
        const image = context.getImageData(0, 0, width, height);
        keyGreen(image.data);
        context.putImageData(image, 0, 0);
      }
      handle = frames ? video.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
    };
    draw();
    return () => {
      stopped = true;
      if (frames) video.cancelVideoFrameCallback(handle);
      else cancelAnimationFrame(handle);
    };
  }, [session.video, session.keyed]);

  return <div ref={frame} className="avatar-layer" data-showing={session.showing} data-keyed={session.keyed} aria-hidden="true">
    <canvas ref={canvas} />
  </div>;
}
