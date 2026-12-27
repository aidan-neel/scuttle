import { Menu } from "@base-ui/react/menu";
import {
  ArrowLeft as ArrowLeftIcon,
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  Dots as DotsIcon,
  ExternalLink as ExternalLinkIcon,
  Message as MessageIcon,
  Trash as TrashIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { ReviewMode, ReviewSummary } from "@scuttle/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { isReviewActive, MODE_LABEL, REVIEW_MODES, reviewOutcome } from "./reviewModel.ts";
import { useReviewStore, useReviewTask } from "./useReviews.ts";

const postedLabel = (at: string): string => {
  const age = formatRelativeAge(at);
  if (age === "now") return "Posted just now";
  return /^\d/.test(age) ? `Posted ${age} ago` : `Posted ${age}`;
};

function RerunMenu({
  mode,
  pending,
  disabled,
  onRerun,
}: {
  readonly mode: ReviewMode;
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly onRerun: (mode: ReviewMode) => void;
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger disabled={disabled} className={buttonClass("secondary", "md", "w-[4.75rem]")}>
        {pending ? (
          <DotSpinner variant="working" label="Starting" />
        ) : (
          <>
            Rerun
            <Icon icon={ChevronDownIcon} className="size-3.5 text-fg-muted" />
          </>
        )}
      </Menu.Trigger>
      <MenuPopup label="Rerun with" align="end" className="min-w-40">
        {REVIEW_MODES.map((option) => (
          <Menu.Item key={option} className={MENU_ITEM_CLASS} onClick={() => onRerun(option)}>
            <span className="flex-1">{MODE_LABEL[option]}</span>
            {option === mode && <span className="text-meta text-fg-muted">Last used</span>}
          </Menu.Item>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}

export function ReviewDetailHeader({
  review,
  showBack,
}: {
  readonly review: ReviewSummary;
  readonly showBack: boolean;
}) {
  const store = useReviewStore();
  const navigate = useNavigate();
  const { pending, error, run } = useReviewTask();
  const [deleting, setDeleting] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();

  const active = isReviewActive(review);
  const outcome = reviewOutcome(review);
  const pull = review.target.kind === "pull_request" ? review.target : null;
  const postable = pull !== null && (outcome === "findings" || outcome === "clean");
  const posted = review.postedToPrAt;
  const busy = pending !== null;

  const post = () =>
    void run("post", "Could not post to the pull request.", () => store.postToPr(review.id));

  const rerun = (mode: ReviewMode) =>
    void run("rerun", "Could not rerun this review.", async () => {
      const next = await store.rerun(review.id, mode);
      if (next.id !== review.id) {
        await navigate({ to: "/reviews", search: { review: next.id }, replace: true });
      }
    });

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-1.5 pr-2 pl-6 md:pr-[calc(0.5rem+var(--desktop-controls-inset))]">
        {showBack && (
          <Link
            to="/reviews"
            replace
            tabIndex={0}
            data-pull-back=""
            aria-label="Reviews"
            className={buttonClass("ghost", "icon", "-ml-2 mr-1 shrink-0 text-fg-secondary")}
          >
            <Icon icon={ArrowLeftIcon} />
          </Link>
        )}
        <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
          {review.projectName}
        </span>
        {postable && posted !== undefined && (
          <span
            title={new Date(posted).toLocaleString()}
            className="mr-1.5 hidden shrink-0 items-center gap-1.5 text-label text-fg-muted @min-[30rem]/review:inline-flex"
          >
            <Icon icon={CheckIcon} className="size-4 text-success" />
            {postedLabel(posted)}
          </span>
        )}
        {active ? (
          <Button
            morphWidth={false}
            className="w-[4.75rem]"
            disabled={busy}
            onClick={() =>
              void run("cancel", "Could not cancel this review.", () => store.cancel(review.id))
            }
          >
            {pending === "cancel" ? <DotSpinner variant="working" label="Cancelling" /> : "Cancel"}
          </Button>
        ) : (
          <RerunMenu
            mode={review.mode}
            pending={pending === "rerun"}
            disabled={busy}
            onRerun={rerun}
          />
        )}
        {postable && posted === undefined && (
          <Button
            variant="primary"
            morphWidth={false}
            className="w-[5.75rem]"
            disabled={busy}
            onClick={post}
          >
            {pending === "post" ? <DotSpinner variant="working" label="Posting" /> : "Post to PR"}
          </Button>
        )}
        <Menu.Root modal={false}>
          <Menu.Trigger
            ref={moreRef}
            aria-label="More actions"
            title="More actions"
            className={buttonClass("ghost", "icon", "text-fg-muted data-popup-open:bg-(--wash)")}
          >
            <Icon icon={DotsIcon} />
          </Menu.Trigger>
          <MenuPopup label="More actions" align="end" className="min-w-48">
            {pull !== null && (
              <Menu.Item className={MENU_ITEM_CLASS} onClick={() => openExternalUrl(pull.url)}>
                <Icon icon={ExternalLinkIcon} className="size-4 text-fg-muted" />
                Open pull request
              </Menu.Item>
            )}
            {postable && posted !== undefined && (
              <Menu.Item className={MENU_ITEM_CLASS} disabled={busy} onClick={post}>
                <Icon icon={MessageIcon} className="size-4 text-fg-muted" />
                Post to PR again
              </Menu.Item>
            )}
            {pull !== null && <MenuSeparator />}
            <Menu.Item
              className={MENU_ITEM_DANGER_CLASS}
              onClick={() => {
                rememberOpener(moreRef.current);
                setDeleting(true);
              }}
            >
              <Icon icon={TrashIcon} className="size-4" />
              Delete
            </Menu.Item>
          </MenuPopup>
        </Menu.Root>
        {!showBack && (
          <Link
            to="/reviews"
            replace
            tabIndex={0}
            aria-label="Close review"
            title="Close review"
            className={buttonClass("ghost", "icon", "shrink-0 text-fg-muted")}
          >
            <Icon icon={XIcon} />
          </Link>
        )}
      </header>
      {error !== null && (
        <p role="alert" className="px-6 pb-2 text-label text-pretty wrap-anywhere text-danger">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this review?"
        description="Its findings and chat are deleted too. Comments already on the pull request stay."
        confirmLabel="Delete"
        returnFocus={returnFocus}
        onConfirm={async () => {
          await store.remove(review.id);
          await navigate({ to: "/reviews", search: {}, replace: true });
        }}
      />
    </>
  );
}
