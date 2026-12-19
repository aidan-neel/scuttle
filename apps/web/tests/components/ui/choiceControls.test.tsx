import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";

let root: Root;
beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});
afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

async function press(element: HTMLElement, key: string) {
  await act(async () => {
    element.focus();
    for (const type of ["keydown", "keyup"])
      element.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
  });
}

test("checkbox toggles on click and Space and ignores disabled clicks", async () => {
  const { Checkbox } = await import("../../../src/components/ui/Checkbox.tsx");
  const { createRoot } = await import("react-dom/client");
  function Choices() {
    const [checked, set] = useState(false);
    return (
      <>
        <Checkbox checked={checked} onCheckedChange={set}>
          Tests
        </Checkbox>
        <Checkbox checked={false} disabled onCheckedChange={set}>
          Screenshot
        </Checkbox>
      </>
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Choices />));
  const boxes = document.querySelectorAll<HTMLElement>('[role="checkbox"]');
  const box = boxes[0]!;
  await act(async () => box.click());
  expect(box.getAttribute("aria-checked")).toBe("true");
  await press(box, " ");
  expect(box.getAttribute("aria-checked")).toBe("false");
  await act(async () => boxes[1]!.click());
  expect(box.getAttribute("aria-checked")).toBe("false");
});

test("radio choices are exclusive and arrow navigation skips disabled options", async () => {
  const { RadioGroup } = await import("../../../src/components/ui/RadioGroup.tsx");
  const { createRoot } = await import("react-dom/client");
  function Choices() {
    const [value, set] = useState("one");
    return (
      <RadioGroup
        label="Action"
        value={value}
        onValueChange={set}
        options={[
          { value: "one", label: "One" },
          { value: "two", label: "Two", disabled: true },
          { value: "three", label: "Three" },
        ]}
      />
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Choices />));
  const radios = document.querySelectorAll<HTMLElement>('[role="radio"]');
  await act(async () => radios[1]!.click());
  expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
  await press(radios[0]!, "ArrowDown");
  expect(radios[2]!.getAttribute("aria-checked")).toBe("true");
  expect(radios[0]!.getAttribute("aria-checked")).toBe("false");
  await act(async () => radios[0]!.click());
  expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
});
