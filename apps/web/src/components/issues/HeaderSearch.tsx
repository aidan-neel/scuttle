import { Search as SearchIcon } from "@mynaui/icons-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { IssueSearchField } from "./IssueSearchField.tsx";

export function HeaderSearch({
  value,
  onChange,
  label,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly label: string;
}) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    flushSync(() => {
      onChange("");
      setOpen(false);
    });
    toggleRef.current?.focus();
  };

  if (open) {
    return <IssueSearchField value={value} onChange={onChange} onClose={close} label={label} />;
  }

  return (
    <Button
      ref={toggleRef}
      variant="ghost"
      size="icon"
      aria-label={label}
      onClick={() => setOpen(true)}
      className="desktop-no-drag"
    >
      <Icon icon={SearchIcon} />
    </Button>
  );
}
