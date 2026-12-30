export function BrandLogo({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="40" height="40" rx="11" fill="#173e76" />
      <rect
        x="0.75"
        y="0.75"
        width="38.5"
        height="38.5"
        rx="10.25"
        stroke="#fafafa"
        strokeOpacity="0.14"
        strokeWidth="1.5"
      />
      <circle cx="18.5" cy="14.7" r="1.7" fill="#fafafa" />
      <path d="M9 26a9.5 9.2 0 0 1 19 0Z" fill="#fafafa" />
      <path
        d="M12.7 23.9a6.2 6.2 0 0 1 3.9-3.8"
        stroke="#173e76"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <rect x="7" y="28.3" width="23" height="2.5" rx="1.25" fill="#fafafa" />
      <path
        d="M29.5 8.1l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3-3.3-1.2 3.3-1.2Z"
        fill="#fafafa"
      />
    </svg>
  );
}
