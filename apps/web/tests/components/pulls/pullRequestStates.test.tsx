import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PullRequestsLoadError,
  PullRequestsNotice,
} from "../../../src/components/pulls/PullRequestStates.tsx";

const failure = (projectName: string, message: string) => ({ projectName, message });

describe("PullRequestsNotice", () => {
  test("names each failing project with its own message", () => {
    const html = renderToStaticMarkup(
      <PullRequestsNotice
        failures={[failure("bogus-remote", "acme/bogus was not found."), failure("gl", "401")]}
        capped={[]}
      />,
    );

    expect(html).toContain("bogus-remote");
    expect(html).toContain("acme/bogus was not found.");
    expect(html).toContain("gl");
    expect(html).toContain("401");
    expect(html).not.toContain("Could not load pull requests");
  });

  test("says which repositories hit the page size without claiming more exist", () => {
    const html = renderToStaticMarkup(<PullRequestsNotice failures={[]} capped={["electrobun"]} />);

    expect(html).toContain("at most 30");
    expect(html).toContain("electrobun");
  });

  test("renders nothing when every project loaded in full", () => {
    expect(renderToStaticMarkup(<PullRequestsNotice failures={[]} capped={[]} />)).toBe("");
  });
});

describe("PullRequestsLoadError", () => {
  test("lists every failing project with its own message", () => {
    const html = renderToStaticMarkup(
      <PullRequestsLoadError failures={[failure("a", "first"), failure("b", "second")]} />,
    );

    expect(html).toContain("Could not load pull requests");
    expect(html).toContain("first");
    expect(html).toContain("second");
  });

  test("renders a backticked command as a code pill instead of raw backticks", () => {
    const html = renderToStaticMarkup(
      <PullRequestsLoadError
        failures={[failure("sivir", "No GitHub login. Run `gh auth login` or connect GitHub.")]}
      />,
    );

    expect(html).not.toContain("`");
    expect(html).toMatch(/<code[^>]*>gh auth login<\/code>/);
    expect(html).toContain("No GitHub login. Run ");
    expect(html).toContain(" or connect GitHub.");
  });

  test("keeps an unpaired backtick as plain text", () => {
    const html = renderToStaticMarkup(
      <PullRequestsLoadError failures={[failure("a", "Odd ` mark")]} />,
    );

    expect(html).toContain("Odd ` mark");
    expect(html).not.toContain("<code");
  });
});
