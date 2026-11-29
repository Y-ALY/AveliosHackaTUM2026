import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

function fit(element: HTMLTextAreaElement) {
  element.style.height = 'auto';
  const border = element.offsetHeight - element.clientHeight;
  element.style.height = `${element.scrollHeight + border}px`;
}

/**
 * A text box that starts at a fixed height and cannot be resized by hand. It grows line by line
 * once the text no longer fits, so the teacher always sees everything they wrote.
 * Works in every browser (CSS field-sizing is not available everywhere) and with uncontrolled fields.
 */
export default function GrowingTextarea({ className, placeholder = 'Type here…', onInput, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (box.current) fit(box.current); });
  return <textarea ref={box} rows={1} {...props} placeholder={placeholder}
    onInput={event => { fit(event.currentTarget); onInput?.(event); }}
    className={`growing-textarea${className ? ` ${className}` : ''}`} />;
}
