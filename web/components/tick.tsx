/**
 * A value that rolls in when it changes: the new text rises into place with a short accent flash, so a fresh
 * quote or block reads as new without the layout moving. Keyed on the value, so only a real change animates.
 * Motion is off when the visitor asks for reduced motion (globals.css).
 */
export function Tick({ value, className = "" }: { value: string; className?: string }) {
  return (
    <span className={`tick ${className}`}>
      <span key={value} className="tick-in">
        {value}
      </span>
    </span>
  );
}
