import React from 'react';

interface BrandMarkProps {
  className?: string;
  showWordmark?: boolean;
}

export function BrandMark({ className = '', showWordmark = true }: BrandMarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      <svg
        width="26"
        height="26"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="28" height="28" rx="7" className="fill-indigo-600 dark:fill-indigo-500" />
        <path
          d="M9 8.5L15 14L9 19.5M15 14H19.5"
          stroke="white"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="9" cy="8.5" r="2" fill="white" />
        <circle cx="9" cy="19.5" r="2" fill="white" />
        <circle cx="19.5" cy="14" r="2.2" fill="white" />
      </svg>
      {showWordmark && (
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap">
          Konnector
        </span>
      )}
    </span>
  );
}
