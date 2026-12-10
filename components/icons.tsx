import type { ButtonHTMLAttributes, ReactNode } from "react";
import Link from "next/link";

function Svg({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ?? "h-4 w-4"}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const Icons = {
  speech: (
    <Svg>
      <path d="M4 5h16v11H9l-5 4z" />
      <path d="M8 9h8M8 12h5" />
    </Svg>
  ),
  plus: (
    <Svg>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  ),
  open: (
    <Svg>
      <path d="M4 20V8l6-4 6 4v12" />
      <path d="M4 11h12" />
    </Svg>
  ),
  external: (
    <Svg>
      <path d="M14 5h5v5" />
      <path d="M10 14 19 5" />
      <path d="M19 13v6H5V5h6" />
    </Svg>
  ),
  archive: (
    <Svg>
      <path d="M4 5h16v4H4z" />
      <path d="M6 9v10h12V9" />
      <path d="M10 13h4" />
    </Svg>
  ),
  unarchive: (
    <Svg>
      <path d="M4 5h16v4H4z" />
      <path d="M6 9v10h12V9" />
      <path d="m9.5 15 2.5-2.5 2.5 2.5" />
      <path d="M12 12.5V18" />
    </Svg>
  ),
  trash: (
    <Svg>
      <path d="M5 7h14" />
      <path d="M9 7V5h6v2" />
      <path d="M8 7l1 12h6l1-12" />
    </Svg>
  ),
  download: (
    <Svg>
      <path d="M12 4v12" />
      <path d="m7 11 5 5 5-5" />
      <path d="M5 20h14" />
    </Svg>
  ),
  markdown: (
    <Svg>
      <path d="M5 6h14v12H5z" />
      <path d="m7 15 3-6 3 6" />
      <path d="M16 9v6l2-2" />
    </Svg>
  ),
  copy: (
    <Svg>
      <rect x="8" y="8" width="11" height="11" rx="2" />
      <path d="M5 16V5h11" />
    </Svg>
  ),
  // A clipboard: an answer pasted from another AI tool.
  pasted: (
    <Svg className="h-3.5 w-3.5">
      <rect x="6" y="4" width="12" height="17" rx="2" />
      <path d="M9 4V3h6v1" />
      <path d="M9 10h6M9 13.5h6M9 17h3.5" />
    </Svg>
  ),
  duplicate: (
    <Svg>
      <rect x="8" y="8" width="11" height="11" rx="2" />
      <path d="M5 16V5h11" />
      <path d="M13.5 11v5M11 13.5h5" />
    </Svg>
  ),
  sidebar: (
    <Svg>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M9 5v14" />
    </Svg>
  ),
  back: (
    <Svg>
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </Svg>
  ),
  reviewed: (
    <Svg>
      <path d="m3 13 4 4 8-9" />
      <path d="m11 15.5 1.5 1.5 8.5-9" />
    </Svg>
  ),
  note: (
    <Svg>
      <path d="M6 4h9l4 4v12H6z" />
      <path d="M15 4v4h4" />
      <path d="M9 12h6M9 16h4" />
    </Svg>
  ),
  image: (
    <Svg>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="m20 16-5-5-8 8" />
    </Svg>
  ),
  noImage: (
    <Svg>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M3 3l18 18" />
    </Svg>
  ),
  pictures: (
    <Svg>
      <rect x="7" y="7" width="13" height="12" rx="2" />
      <path d="M4 15V6a2 2 0 0 1 2-2h9" />
      <path d="m20 16-4-4-6 6" />
    </Svg>
  ),
  grid: (
    <Svg>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 11h16M11 4v16" />
    </Svg>
  ),
  film: (
    <Svg>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4" />
    </Svg>
  ),
  join: (
    <Svg>
      <rect x="3" y="7" width="7" height="10" rx="1.5" />
      <rect x="14" y="7" width="7" height="10" rx="1.5" />
      <path d="M10 12h4" />
    </Svg>
  ),
  check: (
    <Svg>
      <path d="m5 12 5 5 9-10" />
    </Svg>
  ),
  up: (
    <Svg>
      <path d="m6 14 6-6 6 6" />
    </Svg>
  ),
  down: (
    <Svg>
      <path d="m6 10 6 6 6-6" />
    </Svg>
  ),
  refresh: (
    <Svg>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 4v5h-5" />
    </Svg>
  ),
};

const iconButtonClass =
  "inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-line text-muted transition-colors hover:border-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export function IconButton({
  label,
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} className={className ?? iconButtonClass} {...props}>
      {children}
    </button>
  );
}

export function IconLink({
  href,
  label,
  children,
  target,
  className,
}: {
  href: string;
  label: string;
  children: ReactNode;
  target?: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      target={target}
      rel={target === "_blank" ? "noreferrer" : undefined}
      title={label}
      aria-label={label}
      className={className ?? iconButtonClass}
    >
      {children}
    </Link>
  );
}
