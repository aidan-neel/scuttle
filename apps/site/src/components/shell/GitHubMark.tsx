import { siGithub } from "simple-icons";

export const GitHubMark = ({ className }: { readonly className?: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
    <path d={siGithub.path} />
  </svg>
);
