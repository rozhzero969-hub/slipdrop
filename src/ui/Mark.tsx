/** The app's mark: a canary receipt dropping into a slot. */
export const Mark = ({ size = 92 }: { size?: number }) => (
  <svg className="mark" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="SlipDrop">
    <rect width="100" height="100" rx="24" fill="#1c1c1e" />
    <g className="mark-slip">
      <path d="M31 14.500l4.750 4 4.750-4 4.750 4 4.750-4 4.750 4 4.750-4 4.750 4 4.750-4V68H31z" fill="#ffd426" />
      <path d="M39 31h22M39 40h14M39 49h22" stroke="#1c1800" strokeWidth="4" strokeLinecap="round" />
    </g>
    <path d="M14 66h72v10a24 24 0 0 1-24 24H38a24 24 0 0 1-24-24z" fill="#1c1c1e" />
    <rect x="21" y="63" width="58" height="7" rx="3.500" fill="#48484a" />
  </svg>
)
