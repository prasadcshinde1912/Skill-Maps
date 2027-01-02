/** The Northbound SkillMap mark. Adjacent text supplies its accessible name. */
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="15 13 100 102"
      aria-hidden="true"
      focusable="false"
      className="skillmap-brand-mark"
    >
      <path d="M25 23 104 54 72 65 58 105 44 62Z" fill="var(--skillmap-mark-blue, #204fe5)" />
      <path d="M25 23 104 54 44 62Z" fill="var(--skillmap-mark-ink, #14213b)" />
    </svg>
  );
}
