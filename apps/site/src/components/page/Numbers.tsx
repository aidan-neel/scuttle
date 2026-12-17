import { PLATFORMS, VERSION } from "@/lib/download";

const rows = [
  ["built-in providers", import.meta.env.PROVIDER_COUNT],
  ["desktop platforms", PLATFORMS.length],
  ["model tiers", import.meta.env.MODEL_TIERS],
  ["update channels", import.meta.env.UPDATE_TRACKS],
  ["version", VERSION],
] as const;

export const Numbers = () => (
  <section>
    <h2 id="numbers">scuttle/numbers</h2>
    <table aria-labelledby="numbers">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </section>
);
