interface StreamProps {
  readonly text: string;
  readonly count: number;
  readonly className?: string;
}

export const Stream = ({ text, count, className }: StreamProps) => {
  const words = text.split(" ");
  return (
    <span className={`ss-stream ${className ?? ""}`}>
      {words.map((word, index) => (
        <span key={`${index}-${word}`}>
          <span className="ss-stream-word" data-on={index < count || undefined}>
            {word}
          </span>
          {index < words.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );
};
