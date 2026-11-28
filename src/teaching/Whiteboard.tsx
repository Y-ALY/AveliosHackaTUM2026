import { useEffect, useRef, useState, type PointerEvent } from 'react';
import BodyDiagram from './BodyDiagram';

export type Tool = 'pen' | 'highlighter' | 'eraser';
export interface Stroke { tool: Tool; color: string; width: number; points: [number, number][] }
export interface Board { background: 'body' | 'blank'; strokes: Stroke[] }

// Widths are fractions of the board width, so a drawing keeps its proportions at any size.
const WIDTH: Record<Tool, number> = { pen: 0.006, highlighter: 0.035, eraser: 0.045 };
const COLORS = [
  { value: '--color-text', label: 'Neutral ink' },
  { value: '--color-text-accent', label: 'Blue ink' },
  { value: '--color-bg-selected', label: 'Pale blue ink' },
];
const MAX_STROKES = 600;
const MAX_POINTS = 4000;

function paint(context: CanvasRenderingContext2D, stroke: Stroke, width: number, height: number) {
  context.save();
  context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
  context.globalAlpha = stroke.tool === 'highlighter' ? 0.35 : 1;
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineWidth = stroke.width * width;
  context.lineCap = stroke.tool === 'highlighter' ? 'square' : 'round';
  context.lineJoin = 'round';
  const [first, ...rest] = stroke.points;
  if (!rest.length) {
    context.beginPath();
    context.arc(first[0] * width, first[1] * height, context.lineWidth / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.beginPath();
    context.moveTo(first[0] * width, first[1] * height);
    for (const [x, y] of rest) context.lineTo(x * width, y * height);
    context.stroke();
  }
  context.restore();
}

export default function Whiteboard({ value, onChange, disabled = false }: { value: Board; onChange(board: Board): void; disabled?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Stroke | null>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[1].value);
  const [size, setSize] = useState({ width: 0, height: 0 });

  // Keep the canvas pixel size in step with its box (and the screen's pixel density).
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const redraw = (strokes: Stroke[]) => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || !size.width) return;
    const ratio = window.devicePixelRatio || 1;
    if (element.width !== Math.round(size.width * ratio)) element.width = Math.round(size.width * ratio);
    if (element.height !== Math.round(size.height * ratio)) element.height = Math.round(size.height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    for (const stroke of strokes) paint(context, stroke, size.width, size.height);
  };
  useEffect(() => redraw(value.strokes), [value.strokes, size]); // eslint-disable-line react-hooks/exhaustive-deps

  const point = (event: PointerEvent<HTMLCanvasElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return [clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height)];
  };
  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    if (disabled || value.strokes.length >= MAX_STROKES || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const context = event.currentTarget.getContext('2d');
    if (!context) return;
    context.fillStyle = getComputedStyle(event.currentTarget).getPropertyValue(color).trim();
    drawing.current = { tool, color: context.fillStyle, width: WIDTH[tool], points: [point(event)] };
    redraw([...value.strokes, drawing.current]);
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const stroke = drawing.current;
    if (!stroke || stroke.points.length >= MAX_POINTS) return;
    const next = point(event);
    const [lx, ly] = stroke.points[stroke.points.length - 1];
    if (Math.hypot(next[0] - lx, next[1] - ly) < 0.002) return; // skip jitter, keep strokes small
    stroke.points.push(next);
    redraw([...value.strokes, stroke]);
  };
  const end = () => {
    const stroke = drawing.current;
    drawing.current = null;
    if (stroke) onChange({ ...value, strokes: [...value.strokes, stroke] });
  };

  return <div className="whiteboard">
    <div className="whiteboard-tools" role="toolbar" aria-label="Whiteboard tools">
      <div className="whiteboard-group" role="group" aria-label="Tool">
        {(['pen', 'highlighter', 'eraser'] as Tool[]).map(item =>
          <button key={item} type="button" aria-pressed={tool === item} onClick={() => setTool(item)} disabled={disabled}>
            {item === 'pen' ? 'Pen' : item === 'highlighter' ? 'Highlighter' : 'Eraser'}
          </button>)}
      </div>
      <div className="whiteboard-group" role="group" aria-label="Colour">
        {COLORS.map(item => <button key={item.value} type="button" className="whiteboard-swatch" style={{ background: `var(${item.value})` }}
          aria-label={item.label} title={item.label} aria-pressed={color === item.value && tool !== 'eraser'}
          onClick={() => { setColor(item.value); if (tool === 'eraser') setTool('pen'); }} disabled={disabled} />)}
      </div>
      <div className="whiteboard-group" role="group" aria-label="Board">
        <button type="button" onClick={() => onChange({ ...value, strokes: value.strokes.slice(0, -1) })} disabled={disabled || !value.strokes.length}>Undo stroke</button>
        <button type="button" onClick={() => { if (confirm('Clear the whole drawing?')) onChange({ ...value, strokes: [] }); }} disabled={disabled || !value.strokes.length}>Clear drawing</button>
        <select aria-label="Background" value={value.background} disabled={disabled}
          onChange={event => onChange({ ...value, background: event.target.value as Board['background'] })}>
          <option value="body">Body diagram</option>
          <option value="blank">Blank</option>
        </select>
      </div>
    </div>
    <div className="whiteboard-surface">
      {value.background === 'body' && <BodyDiagram />}
      <canvas ref={canvas} aria-label="Drawing area" role="img" className={`whiteboard-canvas whiteboard-canvas--${tool}`}
        onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
    </div>
    {value.strokes.length >= MAX_STROKES && <p role="status">The board is full. Undo or clear some strokes to keep drawing.</p>}
  </div>;
}
