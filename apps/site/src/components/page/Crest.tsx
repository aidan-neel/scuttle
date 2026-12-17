import { SCUTTLE_MARK_PATH } from "@web/components/ui/ScuttleLogo";

const ribbons = Array.from({ length: 52 }, (_, i) => {
  const t = i / 51;
  return `M0 ${200 + 95 * t} C160 ${180 - 210 * t} 240 ${415 - 115 * t} 386 ${180 - 46 * t} S575 ${32 + 255 * t} 760 ${-40 + 184 * t}`;
});

export function Crest() {
  return (
    <svg className="crest" viewBox="0 0 760 340" fill="none" aria-hidden="true">
      <defs>
        <pattern id="screen" width="3" height="3" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="1.2" fill="#f3fafb" />
        </pattern>
        <path id="mark" d={SCUTTLE_MARK_PATH} />
      </defs>
      <g className="ribbons" strokeLinecap="round">
        {ribbons.map((d, i) => (
          <path
            key={d}
            d={d}
            stroke={i < 24 ? "#a2dcdb" : "#87a4c9"}
            strokeWidth={i % 6 === 0 ? 1.6 : 1.15}
            strokeDasharray="0.1 4.4"
            opacity={0.48 + 0.29 * Math.cos(i / 8)}
          />
        ))}
      </g>
      <g transform="translate(320 97) scale(1.24)">
        <g className="float">
          {Array.from({ length: 8 }, (_, i) => (
            <use
              key={i}
              href="#mark"
              x={i - 8}
              y={12 - i * 1.5}
              fill="#0b0b0c"
              stroke="#84a4a7"
              strokeWidth=".5"
            />
          ))}
          <use href="#mark" fill="#384543" stroke="#fff" strokeWidth="1" />
          <use href="#mark" fill="url(#screen)" />
          <path
            d="M55 46l-2 13M77 43l-2 13"
            stroke="#0b0b0c"
            strokeWidth="11"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
}
