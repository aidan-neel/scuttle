import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TokenTypeBreakdown } from "../../../src/components/settings/usage/TokenTypeBreakdown.tsx";

test("cache hit uses measured inputs only and hides unknown rates", () => {
  const render = (cacheMeasuredTokens: number, cacheReadTokens: number) =>
    renderToStaticMarkup(
      <TokenTypeBreakdown
        compact
        totals={{
          cacheReadTokens,
          cacheMeasuredTokens,
          cacheWriteTokens: 0,
          inputTokens: 10000,
          outputTokens: 1,
          processedTokens: 10001 + cacheReadTokens,
        }}
      />,
    );
  expect(render(100, 90)).toContain("90.0% cache hit");
  expect(render(100, 0)).toContain("0.0% cache hit");
  expect(render(0, 0)).not.toContain("cache hit");
});
