import { expect, test } from "../helpers/scuttleFixture.ts";
import { fakeReply, startThreadFromHome, waitForIdleThread } from "../helpers/ui.ts";

const INSTALL_DISPLAY_CAPTURE_MOCK = () => {
  const drawSample = (canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    ctx.fillStyle = "#12151e";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#1d2230";
    ctx.fillRect(0, 0, canvas.width, 54);
    ctx.fillStyle = "#2b3245";
    ctx.fillRect(28, 84, 240, 120);
    ctx.fillRect(292, 84, 320, 260);
    ctx.fillStyle = "#4f46e5";
    ctx.fillRect(46, 152, 118, 34);
    ctx.fillStyle = "#e5e7eb";
    ctx.font = "600 18px sans-serif";
    ctx.fillText("Acme Dashboard", 24, 34);
  };

  const getDisplayMedia = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 400;
    drawSample(canvas);
    return canvas.captureStream(5);
  };
  const existing = navigator.mediaDevices;
  if (existing !== undefined) {
    Object.defineProperty(existing, "getDisplayMedia", {
      configurable: true,
      value: getDisplayMedia,
    });
  } else {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getDisplayMedia,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        enumerateDevices: async () => [],
      },
    });
  }
};

test("Ctrl+Z removes an empty box immediately and only undoes note text while editing", async ({
  page,
}) => {
  await page.addInitScript(INSTALL_DISPLAY_CAPTURE_MOCK);
  await page.goto("/");
  await expect(page.locator("[data-composer-input]")).toBeVisible({ timeout: 20_000 });

  await page.keyboard.press("Control+Shift+Space");
  const overlay = page.locator('[data-testid="lens-overlay"]');
  await expect(overlay).toBeVisible();

  const stage = page.locator('[data-testid="lens-stage"]');
  const box = (await stage.boundingBox())!;
  const drawBox = async (x: number, y: number, toX: number, toY: number) => {
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + toX, box.y + toY, { steps: 5 });
    await page.mouse.up();
  };

  await drawBox(40, 60, 180, 150);
  const input = page.locator('[data-testid="lens-box-input"]');
  await expect(input).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(input).toHaveCount(0);
  await expect(stage.locator("[data-lens-box-id]")).toHaveCount(0);

  await drawBox(60, 80, 220, 190);
  await expect(input).toBeFocused();
  await page.keyboard.type("A");
  await expect(input).toHaveValue("A");
  await page.keyboard.press("Control+z");
  await expect(input).toHaveValue("");
  await expect(input).toBeVisible();
  await expect(stage.locator("[data-lens-box-id]")).toHaveCount(1);
});

test("Lens with no open thread adds the annotated PNG and notes to the Home composer draft", async ({
  page,
}) => {
  await page.addInitScript(INSTALL_DISPLAY_CAPTURE_MOCK);
  await page.goto("/");
  const composer = page.locator("[data-composer-input]");
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await composer.click();
  await page.keyboard.type("Existing home draft");
  await expect(composer).toContainText("Existing home draft");

  await page.keyboard.press("Control+Shift+Space");
  const overlay = page.locator('[data-testid="lens-overlay"]');
  await expect(overlay).toBeVisible();

  const hud = page.locator('[data-testid="lens-hud"]');
  await expect(hud).toContainText("New thread");
  await expect(hud).not.toContainText("No open thread");
  await expect(hud.getByRole("button", { name: /Add to composer/ })).toBeVisible();
  await expect(page.locator('[data-testid="lens-no-thread"]')).toHaveCount(0);

  const stage = page.locator('[data-testid="lens-stage"]');
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 210, box.y + 185, { steps: 6 });
  await page.mouse.up();

  await expect(page.locator('[data-testid="lens-box-input"]')).toBeFocused();
  await page.keyboard.type("Home lens note");
  await page.keyboard.press("Enter");

  await expect(overlay).toBeHidden({ timeout: 10_000 });
  await expect(composer).toContainText("Existing home draft");
  await expect(composer).not.toContainText("[Lens:");
  const lensEmbed = composer.locator('[data-embed-kind="lens"]');
  await expect(lensEmbed).toHaveCount(1);
  await expect(composer.locator('[data-embed-kind="image"]')).toHaveCount(0);
  await lensEmbed.click();
  const preview = page.getByRole("dialog");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("Home lens note");
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
});

test("Settings -> Shortcuts exposes and persists an editable Lens keybind", async ({ page }) => {
  await page.goto("/settings/shortcuts");

  const recorder = page.getByRole("button", { name: /^Lens shortcut:/ });
  await expect(recorder).toBeVisible();
  await expect(recorder).toContainText("Space");

  await recorder.click();
  await expect(recorder).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Alt+Shift+L");
  await expect(recorder).toContainText("L");

  await page.reload();
  const reloadedRecorder = page.getByRole("button", { name: /^Lens shortcut:/ });
  await expect(reloadedRecorder).toContainText("L");

  await page.getByRole("button", { name: "Reset" }).first().click();
  await expect(reloadedRecorder).toContainText("Space");
});

test("Lens captures via Ctrl+Shift+Space, annotates sequential boxes, and sends PNG + notes to the open thread", async ({
  page,
  request,
  scuttle,
}) => {
  await page.addInitScript(INSTALL_DISPLAY_CAPTURE_MOCK);
  const initialPrompt = `Lens target thread ${test.info().testId}`;
  const threadId = await startThreadFromHome(page, initialPrompt);
  await expect(page.locator("main")).toContainText(fakeReply(initialPrompt), { timeout: 20_000 });
  await waitForIdleThread(request, scuttle.serverUrl, threadId);

  await page.keyboard.press("Control+Shift+Space");

  const overlay = page.locator('[data-testid="lens-overlay"]');
  const stage = page.locator('[data-testid="lens-stage"]');
  await expect(overlay).toBeVisible();
  await expect(page.locator('[data-testid="lens-hud"]')).toContainText("Lens");
  await expect(page.locator('[data-testid="lens-no-thread"]')).toHaveCount(0);

  const bounds = await stage.boundingBox();
  expect(bounds).not.toBeNull();
  const box = bounds!;

  await page.mouse.move(box.x + 50, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 210, box.y + 185, { steps: 6 });
  await page.mouse.up();

  const input = page.locator('[data-testid="lens-box-input"]');
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.type("Make this button smaller");

  await page.mouse.move(box.x + 310, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 520, box.y + 240, { steps: 6 });
  await page.mouse.up();

  await expect(page.locator('[data-testid="lens-box-tag"]')).toContainText(
    "Make this button smaller",
  );
  await expect(input).toBeFocused();
  await page.keyboard.type("Fix the overlapping label");

  await page.keyboard.press("Enter");
  await expect(overlay).toBeHidden({ timeout: 10_000 });

  const sentLensChip = page.locator('main [data-chip-kind="lens"]');
  await expect(sentLensChip).toBeVisible({ timeout: 20_000 });
  await expect(sentLensChip).toHaveAttribute("aria-label", /Lens/);
  await expect(page.locator("main")).not.toContainText("[Lens:");
  await sentLensChip.click();
  const preview = page.getByRole("dialog");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("Make this button smaller");
  await expect(preview).toContainText("Fix the overlapping label");
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();

  const stored = await waitForIdleThread(request, scuttle.serverUrl, threadId);
  expect(stored.turns).toHaveLength(2);
  expect(stored.turns[1]?.userMessage).toContain("1. Make this button smaller");
  expect(stored.turns[1]?.userMessage).toContain("2. Fix the overlapping label");

  const threadResponse = await request.get(`${scuttle.serverUrl}/api/threads/${threadId}`);
  expect(threadResponse.status()).toBe(200);
  const threadBody = (await threadResponse.json()) as {
    readonly turns?: ReadonlyArray<{
      readonly attachments?: ReadonlyArray<{ readonly kind?: string; readonly mimeType?: string }>;
    }>;
  };
  const attachments = threadBody.turns?.[1]?.attachments ?? [];
  expect(attachments).toHaveLength(1);
  expect(attachments[0]?.kind).toBe("image");
  expect(attachments[0]?.mimeType).toBe("image/png");
});

test("standalone /lens desktop overlay renders without AppShell and submits via window.scuttleLens", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 400;
    const ctx = canvas.getContext("2d");
    if (ctx !== null) {
      ctx.fillStyle = "#181c26";
      ctx.fillRect(0, 0, 640, 400);
      ctx.fillStyle = "#3b82f6";
      ctx.fillRect(40, 60, 180, 60);
    }
    const imageBase64 = canvas.toDataURL("image/png").split(",")[1] ?? "";
    const session = {
      sessionId: "desktop-session-1",
      capturedAt: "2026-12-16T02:40:00.000Z",
      appName: "Google Chrome",
      windowTitle: "Dashboard",
      pid: 4242,
      imageBase64,
      imageWidth: 640,
      imageHeight: 400,
      windowBounds: null,
      monitorBounds: null,
      targetThreadId: "thread-desktop-1",
      targetThreadTitle: "Polish dashboard header",
    };

    const recorded: { submitted: unknown; canceled: number } = { submitted: null, canceled: 0 };
    Reflect.set(window, "__lensRecorded", recorded);
    Reflect.set(window, "scuttleLens", {
      getSession: async () => session,
      onSession: () => () => undefined,
      submit: async (payload: unknown) => {
        recorded.submitted = payload;
      },
      cancel: async () => {
        recorded.canceled += 1;
      },
    });
  });

  await page.goto("/lens");

  const overlay = page.locator('[data-testid="lens-overlay"]');
  await expect(overlay).toBeVisible();
  await expect(page.locator("[data-sidebar-rail]")).toHaveCount(0);
  await expect(page.locator('[data-testid="lens-hud"]')).toContainText("Google Chrome · Dashboard");
  await expect(page.locator('[data-testid="lens-hud"]')).toContainText("Polish dashboard header");

  const stage = page.locator('[data-testid="lens-stage"]');
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 130, { steps: 5 });
  await page.mouse.up();

  await expect(page.locator('[data-testid="lens-box-input"]')).toBeFocused();
  await page.keyboard.type("Tighten padding here");
  await page.keyboard.press("Enter");

  await expect
    .poll(() =>
      page.evaluate(() => {
        const rec = Reflect.get(window, "__lensRecorded") as { submitted: unknown } | undefined;
        return rec?.submitted ?? null;
      }),
    )
    .not.toBeNull();

  const submitted = await page.evaluate(() => {
    const rec = Reflect.get(window, "__lensRecorded") as {
      submitted: {
        readonly sessionId: string;
        readonly mimeType: string;
        readonly prompt: string;
        readonly targetThreadId: string | null;
        readonly imageBase64: string;
        readonly boxes: ReadonlyArray<{ readonly index: number; readonly note: string }>;
      };
    };
    return rec.submitted;
  });

  expect(submitted.sessionId).toBe("desktop-session-1");
  expect(submitted.mimeType).toBe("image/png");
  expect(submitted.targetThreadId).toBe("thread-desktop-1");
  expect(submitted.prompt).toBe("[Lens: Google Chrome — Dashboard]\n\n1. Tighten padding here");
  expect(submitted.boxes).toHaveLength(1);
  expect(submitted.imageBase64.length).toBeGreaterThan(100);

  await page.keyboard.press("Escape");
  const canceled = await page.evaluate(
    () => (Reflect.get(window, "__lensRecorded") as { canceled: number }).canceled,
  );
  expect(canceled).toBe(1);
});
