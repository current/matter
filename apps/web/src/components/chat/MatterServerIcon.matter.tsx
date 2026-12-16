/** The tilted wire globe used by the phone's network symbol. */
export function MatterServerIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <circle cx="12" cy="12" r="10" />
      <g transform="rotate(35 12 12)">
        <ellipse cx="12" cy="12" rx="4.5" ry="10" />
        <path d="M2 12h20M4 6q8 4 16 0M4 18q8-4 16 0" />
      </g>
    </svg>
  );
}
