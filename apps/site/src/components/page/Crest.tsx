import { useEffect, useRef } from "react";
import { useStill, useVisible } from "@/lib/motion";
import { SCUTTLE_MARK_PATH } from "@web/components/ui/ScuttleLogo";

const ribbons = Array.from({ length: 52 }, (_, i) => {
  const t = i / 51;
  return `M0 ${200 + 95 * t} C160 ${180 - 210 * t} 240 ${415 - 115 * t} 386 ${180 - 46 * t} S575 ${32 + 255 * t} 760 ${-40 + 184 * t}`;
});

export function Crest() {
  const root = useRef<HTMLDivElement>(null);
  const wave = useRef<SVGSVGElement>(null);
  const face = useRef<SVGSVGElement>(null);
  const eyes = useRef<SVGPathElement>(null);
  const visible = useVisible(root);
  const still = useStill();
  const time = useRef(0);
  useEffect(() => {
    const ribbon = wave.current;
    const bot = face.current;
    const blink = eyes.current;
    if (!ribbon || !bot || !blink) return;
    if (still) {
      ribbon.style.transform = bot.style.transform = blink.style.transform = "";
      return;
    }
    if (!visible) return;
    let frame = 0;
    let last = performance.now();
    function drift(now: number) {
      time.current += (now - last) / 1000;
      last = now;
      const t = time.current;
      const lift = Math.sin(t * 1.2);
      if (ribbon && bot && blink) {
        ribbon.style.transform = `translate3d(${3 * Math.sin(t * 0.55)}%,${2 * lift}%,0) skewY(${4 * Math.sin(t * 0.65)}deg) scaleY(${1 + 0.09 * Math.sin(t * 0.88)})`;
        bot.style.transform = `translate3d(0,${5 * lift}px,0) rotate(${2.8 * Math.sin(t * 0.85)}deg)`;
        blink.style.transform = `scaleY(${Math.max(0.09, Math.min(1, Math.abs((t % 4.8) - 3) * 12))})`;
      }
      frame = requestAnimationFrame(drift);
    }
    frame = requestAnimationFrame(drift);
    return () => cancelAnimationFrame(frame);
  }, [still, visible]);
  return (
    <div className="crest" aria-hidden ref={root}>
      <svg ref={wave} className="wave" viewBox="0 0 760 340" fill="none" aria-hidden="true">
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
      </svg>
      <svg ref={face} className="float" viewBox="0 0 120 120" fill="none">
        <defs>
          <pattern id="screen" width="3" height="3" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="1.2" fill="#f3fafb" />
          </pattern>
          <path id="mark" d={SCUTTLE_MARK_PATH} />
        </defs>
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
          ref={eyes}
          d="M55 46l-2 13M77 43l-2 13"
          stroke="#0b0b0c"
          strokeWidth="11"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
