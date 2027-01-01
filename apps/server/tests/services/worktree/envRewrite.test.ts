import { describe, expect, it } from "bun:test";
import { parseEnv } from "../../../src/services/worktree/envFile.ts";
import { rewriteEnvFiles } from "../../../src/services/worktree/envRewrite.ts";
import { PORTS_PER_SLOT, slotPort } from "../../../src/services/worktree/slotStore.ts";

const slotOf = (slot: number) => ({ slot, port: slotPort(slot), portCount: PORTS_PER_SLOT });

const rewrite = (text: string, slot = 3) => {
  const result = rewriteEnvFiles([{ path: ".env", text }], slotOf(slot));
  return { ...result, text: result.files[0]?.text ?? "" };
};

const line = (text: string, slot = 3): string => rewrite(text, slot).text;

describe("env file parsing", () => {
  it("returns the exact bytes when nothing changes", () => {
    const text =
      "# top\r\nA=1\r\nexport B = 'two # not a comment' # note\r\n\r\nKEY=\"line1\nPORT=3000\nline3\"\nEMPTY=\nURL=http://x/#frag\nlast=`q`";
    const document = parseEnv(text);
    expect(document.rewrite((entry) => entry.value)).toBe(text);
    expect(document.entries()).toEqual([
      { key: "A", value: "1" },
      { key: "B", value: "two # not a comment" },
      { key: "KEY", value: "line1\nPORT=3000\nline3" },
      { key: "EMPTY", value: "" },
      { key: "URL", value: "http://x/#frag" },
      { key: "last", value: "q" },
    ]);
  });

  it("changes only the value and keeps quotes, comments and line endings", () => {
    expect(line('export PORT = "3000" # web\r\n# PORT=3000\r\nNAME=x\r\n')).toBe(
      'export PORT = "20060" # web\r\n# PORT=3000\r\nNAME=x\r\n',
    );
  });
});

describe("env ports", () => {
  it("moves each port into the slot's range, PORT first", () => {
    expect(line("VITE_PORT=5173\nPORT=3000\nNEXT_PUBLIC_PORT=3000\nAPI_PORT=4000\n")).toBe(
      "VITE_PORT=20061\nPORT=20060\nNEXT_PUBLIC_PORT=20060\nAPI_PORT=20062\n",
    );
  });

  it("maps one port the same way in every file", () => {
    const { files } = rewriteEnvFiles(
      [
        { path: "apps/api/.env", text: "PORT=4000\nWEB_ORIGIN=http://localhost:3000\n" },
        { path: "apps/web/.env", text: "PORT=3000\nVITE_API_URL=http://localhost:4000/v1\n" },
      ],
      slotOf(1),
    );
    expect(files.map((file) => file.text)).toEqual([
      "PORT=20020\nWEB_ORIGIN=http://localhost:20021\n",
      "PORT=20021\nVITE_API_URL=http://localhost:20020/v1\n",
    ]);
  });

  it("rewrites every local address in a value and leaves other hosts alone", () => {
    expect(
      line(
        "PORT=3000\nCORS=http://localhost:3000,http://127.0.0.1:3000,https://example.com:3000\nWS=ws://app.localhost:3000/hmr\nHOST=localhost:3000\n",
      ),
    ).toBe(
      "PORT=20060\nCORS=http://localhost:20060,http://127.0.0.1:20060,https://example.com:3000\nWS=ws://app.localhost:20060/hmr\nHOST=localhost:20060\n",
    );
  });

  it("keeps the port of a service that every checkout shares", () => {
    const text = "PORT=3000\nS3=http://localhost:9000\nOLLAMA=http://localhost:11434\n";
    expect(line(text)).toBe(text.replace("PORT=3000", "PORT=20060"));
    expect(line("API_PORT=9000\nAPI=http://localhost:9000\n")).toBe(
      "API_PORT=20060\nAPI=http://localhost:20060\n",
    );
  });

  it("warns about a URL whose service has no port setting", () => {
    const result = rewrite("API_URL=http://localhost:4000\n");
    expect(result.text).toBe("API_URL=http://localhost:20060\n");
    expect(result.warnings.map(({ key }) => key)).toEqual(["API_URL"]);
  });

  it("warns when the project has more ports than a slot", () => {
    const urls = Array.from({ length: 21 }, (_, n) => `http://localhost:${4100 + n}`).join(",");
    const result = rewrite(`URLS=${urls}\n`);
    expect(result.warnings.some(({ message }) => message.includes("more ports"))).toBe(true);
  });
});

describe("env databases", () => {
  it("gives Postgres its own database", () => {
    expect(
      line('DATABASE_URL="postgresql://me:p%40ss@localhost:5432/shop?sslmode=disable"\n'),
    ).toBe('DATABASE_URL="postgresql://me:p%40ss@localhost:5432/shop_slot_3?sslmode=disable"\n');
  });

  it("gives Postgres its own schema when the URL names one", () => {
    expect(
      line(
        "DATABASE_URL=postgres://localhost/shop?schema=public\nAUTH_URL=postgres://localhost/shop?schema=auth&x=1\nPOSTGRES_DB=shop\n",
      ),
    ).toBe(
      "DATABASE_URL=postgres://localhost/shop?schema=slot_3\nAUTH_URL=postgres://localhost/shop?schema=auth_slot_3&x=1\nPOSTGRES_DB=shop\n",
    );
  });

  it("keeps the database name within the Postgres limit", () => {
    const name = "d".repeat(63);
    const value = line(`PGDATABASE=${name}\n`, 600).trim().split("=")[1] ?? "";
    expect(value).toHaveLength(63);
    expect(value).toEndWith("_slot_600");
  });

  it("matches the name keys to the URL", () => {
    expect(line("DATABASE_URL=mysql://root@127.0.0.1:3306/shop\nMYSQL_DATABASE=shop\n")).toBe(
      "DATABASE_URL=mysql://root@127.0.0.1:3306/shop_slot_3\nMYSQL_DATABASE=shop_slot_3\n",
    );
  });

  it.each([
    "DATABASE_URL=postgres://u:hunter2@db.example.com:5432/shop\n",
    "DATABASE_URL=mongodb+srv://u:hunter2@cluster.example.net/shop\n",
    "DATABASE_URL=postgres://u:${PASSWORD}@localhost:5432/shop\n",
    "DB_HOST=db.example.com\nDB_NAME=shop\n",
  ])("leaves a remote or unreadable database alone and says so: %s", (text) => {
    const result = rewrite(text);
    expect(result.text).toBe(text);
    expect(result.changes).toEqual([]);
    expect(result.warnings).toHaveLength(1);
  });

  it("renames a SQLite file outside the checkout and leaves a relative one", () => {
    expect(line("A=file:/data/dev.db?mode=rwc\nB=file:./dev.db\n")).toBe(
      "A=file:/data/dev_slot_3.db?mode=rwc\nB=file:./dev.db\n",
    );
  });
});

describe("env Redis and Compose", () => {
  it("uses the slot as the Redis database", () => {
    expect(line("REDIS_URL=redis://localhost:6379\nREDIS_DB=0\n")).toBe(
      "REDIS_URL=redis://localhost:6379/3\nREDIS_DB=3\n",
    );
    expect(line("REDIS_URL=redis://:pw@localhost:6379/0?db=0\n")).toBe(
      "REDIS_URL=redis://:pw@localhost:6379/0?db=3\n",
    );
  });

  it("never picks a database the main checkout uses", () => {
    const text = "CACHE=redis://localhost/1\nQUEUE=redis://localhost/2\n";
    for (let slot = 1; slot <= 30; slot += 1) {
      const indexes = [...line(text, slot).matchAll(/\/(\d+)$/gm)].map((match) => Number(match[1]));
      expect(new Set(indexes).size).toBe(2);
      for (const index of indexes) {
        expect(index).toBeGreaterThan(2);
        expect(index).toBeLessThanOrEqual(15);
      }
    }
  });

  it("stays within 1 to 15 and warns once slots have to share", () => {
    expect(rewrite("REDIS_DB=0\n", 15)).toMatchObject({ text: "REDIS_DB=15\n", warnings: [] });
    const late = rewrite("REDIS_DB=0\n", 16);
    expect(late.text).toBe("REDIS_DB=1\n");
    expect(late.warnings).toHaveLength(1);
  });

  it("leaves a remote Redis alone", () => {
    const text = "REDIS_URL=rediss://u:p@cache.example.com:6380/0\n";
    expect(rewrite(text)).toMatchObject({ text, changes: [] });
    const host = "REDIS_HOST=cache.example.com\nREDIS_DB=0\n";
    expect(line(host)).toBe(host);
  });

  it("gives Compose its own project name", () => {
    expect(line("COMPOSE_PROJECT_NAME=My App\n")).toBe("COMPOSE_PROJECT_NAME=my-app_slot_3\n");
  });

  it("gives no two slots the same values", () => {
    const text =
      "PORT=3000\nDATABASE_URL=postgres://localhost/shop\nREDIS_DB=0\nCOMPOSE_PROJECT_NAME=shop\n";
    const lines = [1, 2, 3].flatMap((slot) => line(text, slot).trim().split("\n"));
    expect(new Set([...lines, ...text.trim().split("\n")]).size).toBe(16);
  });
});

it("reports keys and never values", () => {
  const { changes, warnings } = rewrite(
    "PORT=3000\nDATABASE_URL=postgres://me:hunter2@localhost/shop\nREMOTE=postgres://me:hunter2@db.example.com/shop\nREDIS_URL=redis://:hunter2@localhost\nTOKEN=hunter2\n",
  );
  expect(changes.map(({ key, kind }) => [key, kind])).toEqual([
    ["PORT", "port"],
    ["DATABASE_URL", "database"],
    ["REDIS_URL", "redis"],
  ]);
  expect(JSON.stringify({ changes, warnings })).not.toContain("hunter2");
});
