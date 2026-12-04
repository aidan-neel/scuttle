import {
  createContext,
  type ReactNode,
  use,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

interface HeaderSlotState {
  readonly slot: HTMLDivElement | null;
  readonly activeOwner: string | null;
}

export class HeaderSlotStore {
  private slot: HTMLDivElement | null = null;
  private owners: string[] = [];
  private snapshot: HeaderSlotState = { slot: null, activeOwner: null };
  private readonly listeners = new Set<() => void>();

  private emit() {
    const activeOwner = this.owners.at(-1) ?? null;
    if (this.snapshot.slot === this.slot && this.snapshot.activeOwner === activeOwner) return;
    this.snapshot = { slot: this.slot, activeOwner };
    for (const listener of this.listeners) listener();
  }

  readonly setSlot = (el: HTMLDivElement | null) => {
    if (this.slot === el) return;
    this.slot = el;
    this.emit();
  };

  readonly registerOwner = (id: string) => {
    this.owners = [...this.owners.filter((existing) => existing !== id), id];
    this.emit();
    return () => {
      const next = this.owners.filter((existing) => existing !== id);
      if (next.length === this.owners.length) return;
      this.owners = next;
      this.emit();
    };
  };

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): HeaderSlotState => this.snapshot;
}

const WorkspaceHeaderContext = createContext<HeaderSlotStore | null>(null);

export function WorkspaceHeaderProvider({ children }: { readonly children: ReactNode }) {
  const [store] = useState(() => new HeaderSlotStore());
  return <WorkspaceHeaderContext value={store}>{children}</WorkspaceHeaderContext>;
}

export function useWorkspaceHeaderSlot() {
  const store = use(WorkspaceHeaderContext);
  if (store === null) {
    throw new Error("useWorkspaceHeaderSlot must be called inside <WorkspaceHeaderProvider>.");
  }
  return { setSlot: store.setSlot };
}

const noopSubscribe = () => () => undefined;
const getNullSnapshot = () => null;

export function WorkspaceHeaderActions({ children }: { readonly children: ReactNode }) {
  const store = use(WorkspaceHeaderContext);
  const id = useId();
  useLayoutEffect(() => store?.registerOwner(id), [store, id]);
  const snapshot = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : getNullSnapshot,
    getNullSnapshot,
  );
  if (snapshot === null || snapshot.slot === null || snapshot.activeOwner !== id) return null;
  return createPortal(children, snapshot.slot);
}
