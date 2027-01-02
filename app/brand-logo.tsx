import { ThumbsUp } from "lucide-react";

export function BrandLogo({
  size = 22,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <ThumbsUp
      size={size}
      fill="#fafafa"
      stroke="#fafafa"
      strokeWidth={1.5}
      aria-hidden="true"
      className={className}
    />
  );
}
