/** Front and back body outline for the teacher whiteboard. Fills the board; drawings sit on a canvas above it. */
const LIMB_ARM = 'M30 66C20 68 16 78 15 92L10 200C9 212 11 222 17 224C23 225 25 216 25 206L30 110Z';
const LIMB_LEG = 'M36 180L33 270C32 300 34 330 36 352C30 360 28 366 36 368L54 368C56 362 55 356 54 350L58 270L60 190Z';
const TORSO = 'M30 64C40 58 50 56 60 56C70 56 80 58 90 64C94 66 96 74 94 86L88 130C86 150 88 170 92 192C80 200 40 200 28 192C32 170 34 150 32 130L26 86C24 74 26 66 30 64Z';

function Figure({ x, back }: { x: number; back?: boolean }) {
  const mirror = 'translate(120 0) scale(-1 1)';
  return <g transform={`translate(${x} 16)`}>
    <path d={LIMB_ARM} /><g transform={mirror}><path d={LIMB_ARM} /></g>
    <path d={LIMB_LEG} /><g transform={mirror}><path d={LIMB_LEG} /></g>
    <path d={TORSO} />
    <rect x="52" y="42" width="16" height="18" rx="5" />
    <ellipse cx="60" cy="26" rx="18" ry="22" />
    {back
      ? <path className="body-diagram-detail" d="M60 62V186M44 76C50 82 56 84 60 84M76 76C70 82 64 84 60 84" />
      : <path className="body-diagram-detail" d="M53 24h2M65 24h2M55 36C58 38 62 38 65 36M42 92C48 98 54 98 58 94M78 92C72 98 66 98 62 94M60 150v2" />}
  </g>;
}

export default function BodyDiagram() {
  return <svg className="body-diagram" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <Figure x={14} />
    <Figure x={166} back />
    <g className="body-diagram-labels">
      <text x="74" y="396">Front</text><text x="226" y="396">Back</text>
      {/* The patient's right is on the viewer's left in the front view. */}
      <text x="10" y="40">R</text><text x="130" y="40">L</text>
      <text x="162" y="40">L</text><text x="282" y="40">R</text>
    </g>
  </svg>;
}
