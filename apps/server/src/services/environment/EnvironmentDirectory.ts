import {
  type EnvironmentBinding,
  type EnvironmentChoice,
  type EnvironmentList,
  isSshEnvironmentId,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { CloudError } from "../../cloud/cloudErrors.ts";
import { CloudSyncService } from "../../cloud/CloudSyncService.ts";
import { EnvironmentTransport } from "./remote/EnvironmentTransport.ts";
import { SshEnvironmentService } from "./ssh/SshEnvironmentService.ts";

export class EnvironmentDirectoryError extends Schema.TaggedError<EnvironmentDirectoryError>()(
  "EnvironmentDirectoryError",
  { reason: Schema.Literals(["unavailable", "not-linked"]), detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

/** Turns an environment choice into the binding stored on a project, thread, or bot. */
export class EnvironmentDirectory extends Context.Service<
  EnvironmentDirectory,
  {
    readonly resolve: (
      choice: EnvironmentChoice,
    ) => Effect.Effect<EnvironmentBinding | null, EnvironmentDirectoryError>;
    /** Linked machines and SSH hosts. Works signed out as long as there is an SSH host. */
    readonly list: () => Effect.Effect<EnvironmentList, CloudError>;
  }
>()("scuttle/server/EnvironmentDirectory") {}

export const layer = Layer.effect(
  EnvironmentDirectory,
  Effect.gen(function* () {
    const cloud = yield* CloudSyncService;
    const ssh = yield* SshEnvironmentService;
    const transport = yield* Effect.serviceOption(EnvironmentTransport);

    const resolve = Effect.fn("EnvironmentDirectory.resolve")(function* (
      choice: EnvironmentChoice,
    ) {
      if (choice === null) return null;
      if (isSshEnvironmentId(choice)) {
        const { environment } = yield* ssh
          .get(choice)
          .pipe(
            Effect.mapError(
              (error) =>
                new EnvironmentDirectoryError({ reason: "not-linked", detail: error.detail }),
            ),
          );

        return { id: environment.id, name: environment.name } satisfies EnvironmentBinding;
      }
      if (transport._tag === "Some" && choice === (yield* transport.value.selfId())) return null;

      const { environments } = yield* cloud.listEnvironments().pipe(
        Effect.mapError(
          (error) =>
            new EnvironmentDirectoryError({
              reason: "unavailable",
              detail: `Could not check linked environments: ${error.message}`,
            }),
        ),
      );
      const found = environments.find((environment) => environment.id === choice);
      if (found === undefined) {
        return yield* new EnvironmentDirectoryError({
          reason: "not-linked",
          detail: `Environment "${choice}" is not linked to your Scuttle Connect account. Link it with scuttle pair, then try again.`,
        });
      }

      return { id: found.id, name: found.name } satisfies EnvironmentBinding;
    });

    const list = Effect.fn("EnvironmentDirectory.list")(function* () {
      const hosts = (yield* ssh.list()).map(({ environment }) => environment);
      const linked = yield* cloud
        .listEnvironments()
        .pipe(
          Effect.catch((error) =>
            hosts.length > 0 ? Effect.succeed({ environments: [] }) : Effect.fail(error),
          ),
        );

      return { environments: [...linked.environments, ...hosts] };
    });

    return EnvironmentDirectory.of({ resolve, list });
  }),
);

export type EnvironmentResolver = (
  choice: EnvironmentChoice | undefined,
) => Effect.Effect<EnvironmentBinding | null, EnvironmentDirectoryError>;

/** Uses the directory when the server provides one; without it, as in unit tests, only this machine resolves. */
export const environmentResolver: Effect.Effect<EnvironmentResolver> = Effect.gen(function* () {
  const directory = yield* Effect.serviceOption(EnvironmentDirectory);

  return (choice) => {
    if (choice === undefined || choice === null) return Effect.succeed(null);
    if (directory._tag === "Some") return directory.value.resolve(choice);

    return Effect.fail(
      new EnvironmentDirectoryError({
        reason: "unavailable",
        detail: "Linked environments are not available on this server.",
      }),
    );
  };
});
