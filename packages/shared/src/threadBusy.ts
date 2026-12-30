interface ThreadStatusView {
  readonly kind: string;
  readonly turnEnded?: boolean | undefined;
}

/** A question can stay open after its turn ends, so a thread that needs input may be free to work. */
export const isThreadBusy = (status: ThreadStatusView): boolean =>
  status.kind === "running" || (status.kind === "needs-input" && status.turnEnded !== true);
