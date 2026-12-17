import { useInView } from "motion/react";
import { useAnimate } from "motion/react-mini";
import { useEffect } from "react";
import { PLATFORMS, VERSION } from "@/lib/download";
import { useStill } from "@/lib/motion";

const rows = [
  ["built-in providers", import.meta.env.PROVIDER_COUNT],
  ["desktop platforms", PLATFORMS.length],
  ["model tiers", import.meta.env.MODEL_TIERS],
  ["update channels", import.meta.env.UPDATE_TRACKS],
  ["version", VERSION],
] as const;

function Counter({ value }: { readonly value: number }) {
  return (
    <span className="counter">
      <span className="sr-only">{value}</span>
      <span aria-hidden="true">
        {Array.from({ length: value + 1 }, (_, i) => (
          <span key={i}>{i}</span>
        ))}
      </span>
    </span>
  );
}

export function Numbers() {
  const [table, animate] = useAnimate<HTMLTableElement>();
  const visible = useInView(table, { once: true });
  const still = useStill();
  useEffect(() => {
    if (!visible || still) return;
    const count = animate(
      ".counter > [aria-hidden]",
      { transform: ["translateY(0)", "translateY(calc(2em - 100%))"] },
      { duration: 0.9, ease: "easeOut" },
    );
    return () => count.stop();
  }, [animate, visible, still]);
  return (
    <section className="row">
      <h2 id="numbers">scuttle/numbers</h2>
      <table aria-labelledby="numbers" ref={table}>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{typeof value === "number" && !still ? <Counter value={value} /> : value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
