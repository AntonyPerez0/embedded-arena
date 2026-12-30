import { useId } from "react";
import { SITE } from "../lib/page-titles.js";

/** The mark's drawing: a chip on green solder mask, with gold traces running from its legs. Also in public/favicon.svg. */
export function EmbeddedMark({ gradient }: { gradient: string }) {
  return (
    <>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#23966A" />
          <stop offset="0.55" stopColor="#14694A" />
          <stop offset="1" stopColor="#0B4532" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#${gradient})`} />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="#fff" strokeOpacity="0.22" />
      <path d="M5.5 12.5h5M5.5 19.5h5M21.5 12.5h5M21.5 19.5h5M12.5 5.5v5M19.5 5.5v5M12.5 21.5v5M19.5 21.5v5" stroke="#F0C35A" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="10" y="10" width="12" height="12" rx="2.4" fill="#0A0D0C" stroke="#F0C35A" strokeWidth="1.8" />
      <circle cx="13.4" cy="13.4" r="1" fill="#F0C35A" />
    </>
  );
}

export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <EmbeddedMark gradient={useId()} />
    </svg>
  );
}

export function BrandWordmark() {
  return (
    <>
      <BrandMark />
      <span className="brand-name">{SITE}</span>
    </>
  );
}
