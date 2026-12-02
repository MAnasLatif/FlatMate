/**
 * The FlatMate mark, redrawn from app/assets/images/logo-mark.png: a house
 * over three flatmates. The house follows the text colour so it reads in
 * both themes; the people keep their line colours.
 */
export function LogoMark({ size = 36, title }: { size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="208 196 608 620"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <path
        d="M253 603V453c0-17 8-34 22-44l213-158c14-10 34-10 48 0l213 158c14 10 22 27 22 44v150"
        fill="none"
        stroke="currentColor"
        strokeWidth="46"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g fill="currentColor">
        <rect x="479" y="390" width="42" height="42" rx="8" />
        <rect x="533" y="390" width="42" height="42" rx="8" />
        <rect x="479" y="444" width="42" height="42" rx="8" />
        <rect x="533" y="444" width="42" height="42" rx="8" />
      </g>
      <circle cx="375" cy="603" r="46" fill="var(--green)" />
      <path
        d="M309 756c0-55 18-92 64-92 24 0 41 9 51 18-17 23-27 55-27 92v18h-36c-36 0-52-12-52-36z"
        fill="var(--green)"
      />
      <circle cx="649" cy="603" r="46" fill="var(--purple)" />
      <path
        d="M715 756c0-55-18-92-64-92-24 0-41 9-51 18 17 23 27 55 27 92v18h36c36 0 52-12 52-36z"
        fill="var(--purple)"
      />
      <circle cx="512" cy="569" r="61" fill="var(--blue)" />
      <path
        d="M398 776c0-82 38-128 114-128s114 46 114 128v6c0 14-11 24-24 24H422c-13 0-24-10-24-24z"
        fill="var(--blue)"
      />
    </svg>
  );
}
