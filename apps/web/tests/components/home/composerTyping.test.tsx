import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { act } from "react";
import type { Root } from "react-dom/client";
import { COMPOSER_TYPING_PROPS } from "../../../src/components/home/ComposerSurface.tsx";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

describe("composer typing attributes", () => {
  test("turn off autocorrect and autocapitalize but keep spellcheck on the editable", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () =>
      root?.render(
        <LexicalComposer
          initialConfig={{
            namespace: "composer-typing-test",
            onError: (error) => {
              throw error;
            },
          }}
        >
          <PlainTextPlugin
            contentEditable={<ContentEditable aria-label="Task" {...COMPOSER_TYPING_PROPS} />}
            ErrorBoundary={LexicalErrorBoundary}
          />
        </LexicalComposer>,
      ),
    );

    const editable = container.querySelector('[contenteditable="true"]');
    expect(editable?.getAttribute("autocorrect")).toBe("off");
    expect(editable?.getAttribute("autocapitalize")).toBe("off");
    expect(editable?.getAttribute("spellcheck")).toBe("true");
  });
});
