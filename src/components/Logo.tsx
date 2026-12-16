export function Logo() {
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 48 48"
      role="img"
      aria-label="OrbitReceipt logo"
    >
      <circle cx="24" cy="24" r="7" fill="none" stroke="#8b7bff" strokeWidth="2.5" />
      <ellipse
        cx="24"
        cy="24"
        rx="20"
        ry="8.5"
        fill="none"
        stroke="#2ee6a8"
        strokeWidth="2"
        transform="rotate(-24 24 24)"
      />
      <path
        d="M20.5 24.5l2.6 2.6 4.6-5.2"
        fill="none"
        stroke="#e8ecff"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="41" cy="15" r="2.6" fill="#2ee6a8" />
    </svg>
  );
}
