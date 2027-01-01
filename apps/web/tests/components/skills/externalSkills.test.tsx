import { beforeEach, describe, expect, test } from "bun:test";
import type { AddExternalSkillInput, ExternalSkill } from "@scuttle/contracts";
import { act, useState } from "react";
import { AddExternalSkillDialog } from "../../../src/components/skills/external/AddExternalSkillDialog.tsx";
import { ExternalSkillDetails } from "../../../src/components/skills/external/ExternalSkillDetails.tsx";
import { RemoveExternalSkillDialog } from "../../../src/components/skills/external/RemoveExternalSkillDialog.tsx";
import { SkillsCatalogList } from "../../../src/components/skills/SkillsCatalogList.tsx";
import { useExternalSkills } from "../../../src/lib/externalSkills.ts";
import { makeExternalSkill, makeSkill } from "../../support/agentStackFixtures.ts";
import {
  buttonByText,
  renderComponent,
  requests,
  setRoutes,
  switchNamed,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const NEXT_COMMIT = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const writes = () => requests.filter(({ method }) => method !== "GET");

const click = (root: HTMLElement, text: string) =>
  act(async () => {
    const button = buttonByText(root, text);
    if (button === undefined) throw new Error(`No "${text}" button.`);
    button.click();
  });

const renderDetails = (skill: ExternalSkill) => {
  setRoutes({
    "GET /api/external-skills": { status: 200, body: [skill] },
    [`PATCH /api/external-skills/${skill.id}`]: { status: 200, body: skill },
    [`POST /api/external-skills/${skill.id}/update`]: {
      status: 200,
      body: { ...skill, commit: NEXT_COMMIT, state: { kind: "current" } },
    },
  });

  function Details() {
    const external = useExternalSkills("catalog");
    const [loaded] = external.skills;
    if (loaded === undefined) return null;
    return (
      <ExternalSkillDetails
        skill={loaded}
        busy={external.busyId === loaded.id}
        error={external.failure?.message ?? null}
        onUpdate={(input) => void external.update(loaded.id, input)}
        onCheck={() => void external.check(loaded.id)}
        onMovePin={() => void external.movePin(loaded.id)}
      />
    );
  }
  return renderComponent(Details, "Repository");
};

describe("external skill details", () => {
  test("installs an update and shows the commit it moved to", async () => {
    const host = await renderDetails(
      makeExternalSkill("notes", { state: { kind: "update-available", commit: NEXT_COMMIT } }),
    );
    expect(host.textContent).toContain("1111111");

    await click(host, "Update to 2222222");

    await waitForText(host, "2222222");
    expect(host.textContent).not.toContain("Update available");
    expect(writes()).toEqual([
      { url: "/api/external-skills/notes/update", method: "POST", body: {} },
    ]);
  });

  test("checks a pinned skill without moving its pin", async () => {
    const skill = makeExternalSkill("notes", {
      pinnedCommit: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      state: { kind: "update-available", commit: NEXT_COMMIT },
    });
    const host = await renderDetails(skill);
    expect(switchNamed(host, "Install updates automatically")?.hasAttribute("data-disabled")).toBe(
      true,
    );

    await click(host, "Check now");
    await waitForText(host, "Check now");
    expect(writes().at(-1)?.body).toEqual({});
  });

  test("sends force when a pinned skill is updated", async () => {
    const skill = makeExternalSkill("notes", {
      pinnedCommit: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      state: { kind: "update-available", commit: NEXT_COMMIT },
    });
    const host = await renderDetails(skill);

    await click(host, "Update to 2222222");

    await waitForText(host, "2222222");
    expect(writes().at(-1)?.body).toEqual({ force: true });
  });

  test("pins and unpins", async () => {
    const host = await renderDetails(makeExternalSkill("notes"));

    await click(host, "Pin");

    expect(writes()).toEqual([
      { url: "/api/external-skills/notes", method: "PATCH", body: { pinned: true } },
    ]);
  });

  test("names the edited files that block updates, and offers no update", async () => {
    const changedFiles = ["SKILL.md", "a.md", "b.md", "c.md", "d.md", "e.md"];
    const host = await renderDetails(
      makeExternalSkill("notes", { state: { kind: "dirty", changedFiles } }),
    );

    expect(host.textContent).toContain("Local edits are blocking updates");
    expect(host.textContent).toContain("SKILL.md");
    expect(host.textContent).toContain("2 more");
    expect(buttonByText(host, "Update to")).toBeUndefined();
  });
});

describe("adding a skill from Git", () => {
  let added: Array<AddExternalSkillInput> = [];
  let refusal: Error | null = null;

  function Dialog() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <p>{open ? "Dialog open" : "Dialog closed"}</p>
        <AddExternalSkillDialog
          open={open}
          onOpenChange={setOpen}
          onAdd={async (input) => {
            added.push(input);
            if (refusal !== null) throw refusal;
          }}
        />
      </>
    );
  }

  const field = (label: string): HTMLInputElement => {
    const input = [...document.querySelectorAll("label")]
      .find((candidate) => candidate.textContent === label)
      ?.querySelector("input");
    if (!(input instanceof HTMLInputElement)) throw new Error(`No ${label} field.`);
    return input;
  };

  beforeEach(() => {
    added = [];
    refusal = null;
  });

  test("needs only a repository and uses the daily, slash-only defaults", async () => {
    const host = await renderComponent(Dialog, "Dialog open");
    expect(buttonByText(document.body, "Add skill")?.disabled).toBe(true);

    await typeInto(field("Repository"), "  acme/notes ");
    await click(document.body, "Add skill");

    await waitForText(host, "Dialog closed");
    expect(added).toEqual([
      { repoUrl: "acme/notes", activation: "slash", autoUpdate: true, checkIntervalHours: 24 },
    ]);
  });

  test("sends a branch and name when given", async () => {
    await renderComponent(Dialog, "Dialog open");

    await typeInto(field("Repository"), "acme/notes");
    await typeInto(field("Branch"), "next");
    await typeInto(field("Name"), "my-notes");
    await click(document.body, "Add skill");

    expect(added[0]).toMatchObject({ branch: "next", id: "my-notes" });
  });

  test("stays open with its fields when the repository cannot be added", async () => {
    refusal = new Error("The repository has no SKILL.md.");
    const host = await renderComponent(Dialog, "Dialog open");

    await typeInto(field("Repository"), "acme/notes");
    await click(document.body, "Add skill");

    await waitForText(document.body, "The repository has no SKILL.md.");
    expect(host.textContent).toContain("Dialog open");
    expect(field("Repository").value).toBe("acme/notes");
  });
});

describe("removing a skill from Git", () => {
  const removeDialogFor = (skill: ExternalSkill, removals: Array<boolean>) =>
    function Dialog() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <p>{open ? "Dialog open" : "Dialog closed"}</p>
          <RemoveExternalSkillDialog
            skill={skill}
            open={open}
            onOpenChange={setOpen}
            onRemove={async ({ force }) => void removals.push(force)}
          />
        </>
      );
    };

  test("removes a clean checkout without force", async () => {
    const removals: Array<boolean> = [];
    const host = await renderComponent(
      removeDialogFor(makeExternalSkill("notes"), removals),
      "Dialog open",
    );

    await click(document.body, "Remove");

    await waitForText(host, "Dialog closed");
    expect(removals).toEqual([false]);
  });

  test("warns that local edits are lost before it forces removal", async () => {
    const removals: Array<boolean> = [];
    const edited = makeExternalSkill("notes", {
      state: { kind: "dirty", changedFiles: ["SKILL.md"] },
    });
    const host = await renderComponent(removeDialogFor(edited, removals), "Dialog open");
    expect(document.body.textContent).toContain("including edits that were never committed");

    await click(document.body, "Discard edits and remove");

    await waitForText(host, "Dialog closed");
    expect(removals).toEqual([true]);
  });
});

describe("the skill list", () => {
  test("keeps a Git skill listed when its files cannot be read", async () => {
    const selected: Array<string> = [];
    const host = await renderComponent(
      () => (
        <SkillsCatalogList
          query=""
          onQueryChange={() => {}}
          visible={[makeSkill("drafts"), makeSkill("notes", { source: "external" })]}
          unloadable={[makeExternalSkill("broken", { state: { kind: "missing" } })]}
          loadError={null}
          emptyMessage="No skills yet."
          activeSkillId="notes"
          editedSet={new Set(["drafts"])}
          updateSet={new Set(["broken"])}
          onSelectSkill={(id) => selected.push(id)}
        />
      ),
      "From Git",
    );

    expect(buttonByText(host, "/drafts")?.textContent).toContain("Edited locally");
    expect(buttonByText(host, "/notes")?.getAttribute("aria-current")).toBe("true");
    expect(buttonByText(host, "/broken")?.textContent).toContain("acme/broken");
    expect(buttonByText(host, "/broken")?.textContent).toContain("Needs attention");
    await click(host, "/broken");
    expect(selected).toEqual(["broken"]);
  });
});
