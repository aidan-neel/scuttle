interface ThreadNoticesProps {
  readonly notices: ReadonlyArray<string>;
}

export function ThreadNotices({ notices }: ThreadNoticesProps) {
  return notices.map((text) => (
    <div
      key={text}
      role="alert"
      className="max-h-[min(8rem,20dvh)] overflow-y-auto rounded-control border border-danger/30 bg-danger/10 px-3 py-1.5 text-label wrap-anywhere whitespace-pre-wrap text-danger"
    >
      {text}
    </div>
  ));
}
