import { type Feedback, FeedbackLine } from "@/components/git/fields.tsx";

export function CloudFeedbackRow({ feedback }: { readonly feedback: Feedback }) {
  if (feedback === null) return null;

  return (
    <div className="px-3 py-2.5">
      <FeedbackLine feedback={feedback} />
    </div>
  );
}
