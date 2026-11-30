import { createContext, type ReactNode, useContext, useState } from "react";

type VoiceNoticeSlot =
  | { readonly kind: "floating" }
  | { readonly kind: "row"; readonly element: HTMLElement | null };

const VoiceNoticeSlotContext = createContext<VoiceNoticeSlot>({ kind: "floating" });

export const useVoiceNoticeSlot = () => useContext(VoiceNoticeSlotContext);

export function VoiceNoticeStack({ children }: { readonly children: ReactNode }) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  return (
    <VoiceNoticeSlotContext value={{ kind: "row", element }}>
      <div>
        <div ref={setElement} />
        {children}
      </div>
    </VoiceNoticeSlotContext>
  );
}
