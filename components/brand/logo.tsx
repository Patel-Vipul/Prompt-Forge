
import Link from "next/link";

interface LogoProps {
  size?: number;
  showText?: boolean;
  className?: string;
}

export default function Logo({
  size = 36,
  showText = true,
  className = "",
}: LogoProps) {
  return (
    <Link
      href="/"
      className={`flex items-center gap-2 ${className}`}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect
          width="40"
          height="40"
          rx="12"
          fill="currentColor"
          className="text-primary"
        />

        <path
          d="M12 12H28V16H16V20H25V24H16V29H12V12Z"
          fill="white"
        />

        <path
          d="M28 19L29.5 22.5L33 24L29.5 25.5L28 29L26.5 25.5L23 24L26.5 22.5L28 19Z"
          fill="white"
        />
      </svg>

      {showText && (
        <span className="text-xl font-bold tracking-tight">
          Prompt<span className="text-primary">Forge</span>
        </span>
      )}
    </Link>
  );
}
