export default function AdminLogo({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="120" height="120" rx="27" fill="#171914" />
      <g fill="#C5C7B2">
        <path d="M17 103V80.48Q17 70.15 27.33 70.15h6.38V103Z" />
        <path d="M40.1 103V68.05Q40.1 57.73 50.42 57.73h6.39V103Z" />
        <path d="M63.19 103V50.93Q63.19 40.6 73.52 40.6h6.38V103Z" />
        <path d="M86.29 103V27.33Q86.29 17 96.62 17H103v86Z" />
      </g>
      <circle cx="94" cy="94" r="20" fill="#171914" stroke="#C5C7B2" strokeWidth="2.5" />
      <g fill="none" stroke="#F1F0E9" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="94" cy="87.5" rx="9" ry="4" />
        <path d="M85 87.5v13c0 2.2 4 4 9 4s9-1.8 9-4v-13" />
        <path d="M85 94c0 2.2 4 4 9 4s9-1.8 9-4" />
      </g>
    </svg>
  )
}
