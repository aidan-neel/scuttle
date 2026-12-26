import { SearchCheck as SearchCheckIcon } from "@mynaui/icons-react";
import type { SectionEntry } from "../sections.ts";

export const REVIEWS_CATALOG_ENTRY: SectionEntry = {
  id: "reviews",
  label: "Reviews",
  description: "When Scuttle reviews changes, with which model, and what it posts.",
  icon: SearchCheckIcon,
  keywords: ["code review", "auto-review", "findings"],
  groups: [
    {
      id: "auto-review",
      label: "Auto-Review",
      keywords: ["automatic", "check now", "interval", "poll"],
    },
    {
      id: "models",
      label: "Mode and models",
      keywords: ["spark", "flash", "deep", "depth", "budget", "verifier", "effort"],
    },
    {
      id: "triggers",
      label: "Triggers",
      keywords: ["pull request opens", "new commits", "mention", "drafts", "agent turn"],
    },
    {
      id: "posting",
      label: "Pull request posting",
      keywords: ["comments", "inline", "commit check", "status", "threshold"],
    },
    {
      id: "scope",
      label: "Scope and guidelines",
      keywords: ["exclude", "ignore", "glob", "projects", "instructions", "SCUTTLE_REVIEW.md"],
    },
  ],
};
