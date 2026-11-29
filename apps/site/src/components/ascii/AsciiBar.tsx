import { asciiBar } from "@/lib/ascii/glyphs";

interface AsciiBarProps {
  readonly progress: number;
  readonly cells: number;
  readonly label: string;
  readonly className?: string;
}

export const AsciiBar = ({ progress, cells, label, className }: AsciiBarProps) => (
  <span
    role="progressbar"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(progress * 100)}
    className={`glyphs inline-block whitespace-pre select-none ${className ?? ""}`}
  >
    {asciiBar(progress, cells)}
  </span>
);
