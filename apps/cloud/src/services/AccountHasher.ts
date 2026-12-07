import { createHmac, randomBytes } from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CloudConfig } from "../config.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";

const PEPPER_KEY = "telemetry_pepper";

export class AccountHasher extends Context.Service<
  AccountHasher,
  {
    /** Lowercase-hex HMAC-SHA256 of the user id: stable per account, useless without the pepper. */
    readonly hashOf: (userId: string) => string;
  }
>()("scuttle/cloud/AccountHasher") {}

export const layer = Layer.effect(
  AccountHasher,
  Effect.gen(function* () {
    const { telemetryPepper } = yield* CloudConfig;
    const { db } = yield* CloudDatabase;
    const pepper =
      telemetryPepper ??
      (yield* tryDb("loadPepper", () => {
        db.query("INSERT OR IGNORE INTO metadata (key, value) VALUES (?, ?)").run(
          PEPPER_KEY,
          randomBytes(32).toString("hex"),
        );
        const row = db
          .query<{ value: string }, [string]>("SELECT value FROM metadata WHERE key = ?")
          .get(PEPPER_KEY);
        if (row === null) throw new Error("The telemetry pepper could not be stored.");

        return row.value;
      }).pipe(Effect.orDie));

    return AccountHasher.of({
      hashOf: (userId) => createHmac("sha256", pepper).update(userId).digest("hex"),
    });
  }),
);
