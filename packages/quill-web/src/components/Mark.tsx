/** Quill's mark: an envelope closed with a small engraved seal. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="mark">
      <rect x="3" y="8" width="26" height="17" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M3.9 9 16 18.5 28.1 9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="16" cy="18.5" r="5.2" fill="var(--note)" />
      <path
        d="M16 14.6l1.1 2.3 2.5.3-1.8 1.7.4 2.5-2.2-1.2-2.2 1.2.4-2.5-1.8-1.7 2.5-.3z"
        fill="none"
        stroke="var(--sheet)"
        strokeWidth=".9"
        strokeLinejoin="round"
      />
    </svg>
  );
}
