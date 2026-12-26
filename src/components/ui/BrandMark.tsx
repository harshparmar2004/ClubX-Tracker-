"use client";

import { useId } from "react";

interface BrandMarkProps {
  className?: string;
  size?: number;
}

/**
 * Restrained Instagram-gradient interlocking X brand mark.
 * Uses only CSS custom property tokens from globals.css (zero raw color values).
 */
export function BrandMark({ className = "h-9 w-9", size = 36 }: BrandMarkProps) {
  const uid = useId().replace(/:/g, "");
  const gradPrimaryId = `clubx-ig-grad-${uid}`;
  const gradSecondaryId = `clubx-ig-grad-soft-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="-38 -38 76 76"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={gradPrimaryId}
          x1="-34"
          y1="-34"
          x2="34"
          y2="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--ig-grad-start)" />
          <stop offset="55%" stopColor="var(--ig-grad-mid)" />
          <stop offset="100%" stopColor="var(--ig-grad-end)" />
        </linearGradient>
        <linearGradient
          id={gradSecondaryId}
          x1="-34"
          y1="34"
          x2="34"
          y2="-34"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--ig-grad-start)" />
          <stop offset="55%" stopColor="var(--ig-grad-mid)" />
          <stop offset="100%" stopColor="var(--ig-grad-end)" />
        </linearGradient>
      </defs>

      {/* Primary diagonal bar (top-left -> bottom-right) */}
      <path
        d="M -34 -34 L -15 -34 Q -10.5 -34 -8 -30.5 L 34 34 L 15 34 Q 10.5 34 8 30.5 Z"
        fill={`url(#${gradPrimaryId})`}
      />

      {/* Opposing split diagonal arms (bottom-left -> top-right) */}
      <path
        d="M 15 -34 L 34 -34 L 11.25 -2.43 L 1.75 -15.61 L 12.2 -30.1 Q 13.8 -34 15 -34 Z"
        fill={`url(#${gradSecondaryId})`}
        opacity="0.92"
      />
      <path
        d="M -15 34 L -34 34 L -11.25 2.43 L -1.75 15.61 L -12.2 30.1 Q -13.8 34 -15 34 Z"
        fill={`url(#${gradSecondaryId})`}
        opacity="0.92"
      />
    </svg>
  );
}
