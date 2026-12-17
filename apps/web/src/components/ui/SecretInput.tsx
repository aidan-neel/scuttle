import { Eye, EyeOff } from "@mynaui/icons-react";
import { SECRET_VALUE_MAX_LENGTH } from "@scuttle/contracts";
import { type ComponentProps, useState } from "react";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

export const SECRET_FIELD =
  "h-8 w-full min-w-0 rounded-control bg-chrome px-2.5 font-mono text-label text-fg shadow-raised outline-none placeholder:font-sans placeholder:text-fg-faint focus:shadow-focus disabled:opacity-60";

type SecretInputProps = Pick<
  ComponentProps<"input">,
  "ref" | "id" | "aria-label" | "placeholder" | "disabled" | "onChange" | "onKeyDown"
>;

export function SecretInput(props: SecretInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? "text" : "password"}
        maxLength={SECRET_VALUE_MAX_LENGTH}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        className={`${SECRET_FIELD} pr-9`}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        tooltip={false}
        disabled={props.disabled}
        aria-label={visible ? "Hide secret" : "Show secret"}
        aria-pressed={visible}
        onClick={() => setVisible(!visible)}
        className="absolute top-1/2 right-1 -translate-y-1/2"
      >
        <Icon icon={visible ? EyeOff : Eye} />
      </Button>
    </div>
  );
}
