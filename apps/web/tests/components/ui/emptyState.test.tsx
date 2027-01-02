import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EmptyState, EmptyStateAction } from "../../../src/components/ui/EmptyState.tsx";

test("shows a hidden mascot, a title and one action", () => {
  const html = renderToStaticMarkup(
    <EmptyState mascot="automations" title="No automations yet">
      <EmptyStateAction>New automation</EmptyStateAction>
    </EmptyState>,
  );

  expect(html).toMatch(/<svg[^>]*aria-hidden="true"[^>]*data-mascot="automations"/);
  expect(html).toContain("No automations yet</h2>");
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).not.toMatch(/<p[ >]/);
});

test("has no button when the page has nothing to create", () => {
  const html = renderToStaticMarkup(<EmptyState mascot="work" title="No work yet" />);

  expect(html).not.toContain("<button");
});
