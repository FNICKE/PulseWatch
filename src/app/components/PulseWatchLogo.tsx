import { useId } from "react";

export function PulseWatchLogo({ size = 36 }: { size?: number }) {
  const uid = useId().replace(/:/g, "");
  const bgId = `pw-bg-${uid}`;
  const glowId = `pw-glow-${uid}`;
  const waveId = `pw-wave-${uid}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 96 96"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0, borderRadius: `${Math.round(size * 0.24)}px` }}
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="6" x2="88" y2="90" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="52%" stopColor="#1e3a8a" />
          <stop offset="100%" stopColor="#0f766e" />
        </linearGradient>
        <radialGradient id={glowId} cx="72%" cy="22%" r="60%">
          <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={waveId} x1="14" y1="48" x2="82" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#93c5fd" />
          <stop offset="50%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#5eead4" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="92" height="92" rx="22" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="92" height="92" rx="22" fill={`url(#${glowId})`} />
      <rect x="3" y="3" width="90" height="90" rx="21" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="2" />
      <circle cx="48" cy="48" r="29" stroke="#ffffff" strokeOpacity="0.14" strokeWidth="2" />
      <circle cx="48" cy="48" r="19" stroke="#5eead4" strokeOpacity="0.26" strokeWidth="1.5" strokeDasharray="4 4" />
      <path
        d="M15 50H29L37 31L48 66L58 37L65 50H81"
        stroke={`url(#${waveId})`}
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="75" cy="21" r="8.5" fill="#0b1120" fillOpacity="0.6" />
      <circle cx="75" cy="21" r="5.5" fill="#34d399" />
      <circle cx="73.2" cy="19.3" r="1.7" fill="#d1fae5" />
    </svg>
  );
}
