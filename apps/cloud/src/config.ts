import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

export interface GithubCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface CloudConfigValues {
  /** Origin the server is reached at, with no trailing slash, such as `https://api.usescuttle.com`. */
  readonly publicUrl: string;
  readonly secureCookies: boolean;
  readonly host: string;
  readonly port: number;
  readonly dbPath: string;
  readonly github: GithubCredentials | null;
  readonly metricsToken: string | null;
  readonly trustProxy: boolean;
  /** Key for account hashes in telemetry; null means a generated one is kept in the database. */
  readonly telemetryPepper: string | null;
}

export class CloudConfig extends Context.Service<CloudConfig, CloudConfigValues>()(
  "scuttle/cloud/CloudConfig",
) {}

export const layer = (values: CloudConfigValues) => Layer.succeed(CloudConfig)(values);

export class CloudConfigError extends Schema.TaggedError<CloudConfigError>()("CloudConfigError", {
  message: Schema.String,
}) {}

const isOriginUrl = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const isHttp = url.protocol === "http:" || url.protocol === "https:";

  return isHttp && url.pathname === "/" && url.search === "" && url.hash === "" && !url.username;
};

const PublicUrl = Schema.String.check(
  Schema.makeFilter(isOriginUrl, {
    expected: "an http(s) origin with no path, such as https://api.usescuttle.com",
  }),
);

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const Port = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 65535 }),
);

const CloudEnv = Schema.Struct({
  SCUTTLE_CLOUD_PUBLIC_URL: Schema.optional(PublicUrl),
  SCUTTLE_CLOUD_HOST: Schema.optional(NonEmpty),
  SCUTTLE_CLOUD_PORT: Schema.optional(Port),
  SCUTTLE_CLOUD_DB_PATH: Schema.optional(NonEmpty),
  GITHUB_CLIENT_ID: Schema.optional(Schema.String),
  GITHUB_CLIENT_SECRET: Schema.optional(Schema.String),
  SCUTTLE_CLOUD_METRICS_TOKEN: Schema.optional(Schema.String),
  SCUTTLE_TELEMETRY_PEPPER: Schema.optional(Schema.String),
  SCUTTLE_CLOUD_TRUST_PROXY: Schema.optional(Schema.Literals(["0", "1", ""])),
});

const nonBlank = (value: string | undefined): string | null =>
  value === undefined || value.trim() === "" ? null : value.trim();

const readGithub = (
  clientId: string | null,
  clientSecret: string | null,
): Effect.Effect<GithubCredentials | null, CloudConfigError> => {
  if (clientId === null && clientSecret === null) return Effect.succeed(null);
  if (clientId === null || clientSecret === null) {
    return Effect.fail(
      new CloudConfigError({
        message: "Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or neither.",
      }),
    );
  }

  return Effect.succeed({ clientId, clientSecret });
};

const MIN_PEPPER_LENGTH = 32;

const readPepper = (value: string | null): Effect.Effect<string | null, CloudConfigError> =>
  value === null || value.length >= MIN_PEPPER_LENGTH
    ? Effect.succeed(value)
    : Effect.fail(
        new CloudConfigError({
          message: `SCUTTLE_TELEMETRY_PEPPER must be at least ${MIN_PEPPER_LENGTH} characters. Generate one with \`openssl rand -hex 32\`, or unset it to let the server generate and keep its own.`,
        }),
      );

export const readCloudConfig = Effect.fn("CloudConfig.read")(function* (
  env: Record<string, string | undefined>,
) {
  const decoded = yield* Schema.decodeUnknownEffect(CloudEnv)(env).pipe(
    Effect.mapError(
      (error) => new CloudConfigError({ message: `Invalid environment: ${error.message}` }),
    ),
  );
  const publicUrl = new URL(decoded.SCUTTLE_CLOUD_PUBLIC_URL ?? "http://127.0.0.1:8787").origin;
  const github = yield* readGithub(
    nonBlank(decoded.GITHUB_CLIENT_ID),
    nonBlank(decoded.GITHUB_CLIENT_SECRET),
  );

  const telemetryPepper = yield* readPepper(nonBlank(decoded.SCUTTLE_TELEMETRY_PEPPER));

  return {
    publicUrl,
    secureCookies: publicUrl.startsWith("https:"),
    host: decoded.SCUTTLE_CLOUD_HOST ?? "127.0.0.1",
    port: decoded.SCUTTLE_CLOUD_PORT ?? 8787,
    dbPath: decoded.SCUTTLE_CLOUD_DB_PATH ?? "./.scuttle-cloud/cloud.sqlite",
    github,
    metricsToken: nonBlank(decoded.SCUTTLE_CLOUD_METRICS_TOKEN),
    trustProxy: decoded.SCUTTLE_CLOUD_TRUST_PROXY === "1",
    telemetryPepper,
  } satisfies CloudConfigValues;
});
