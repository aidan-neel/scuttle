import {
  DeviceApproveRequest,
  DevicePollRequest,
  PasswordSignInRequest,
  PasswordSignUpRequest,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { CloudConfig } from "../config.ts";
import { AccountService } from "../services/AccountService.ts";
import { DeviceAuthService } from "../services/DeviceAuthService.ts";
import { AccountHasher } from "../services/AccountHasher.ts";
import { PasswordAuth } from "../services/PasswordAuth.ts";
import { GithubSignIn } from "../services/GithubSignIn.ts";
import { requireUser, sessionCredential } from "./auth.ts";
import { readJson } from "./body.ts";
import { OAUTH_STATE_COOKIE, SESSION_COOKIE, readCookie, serializeCookie } from "./cookies.ts";
import { respond, respondEmpty, respondWith } from "./respond.ts";
import type { Route } from "./router.ts";

const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const STATE_MAX_AGE_SECONDS = 10 * 60;

const STATE_COOKIE_PATH = "/v1/auth/github";

const withCookies = (response: Response, cookies: ReadonlyArray<string>): Response => {
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);

  return response;
};

const redirect = (location: string, cookies: ReadonlyArray<string>): Response =>
  withCookies(new Response(null, { status: 302, headers: { Location: location } }), cookies);

const clearSessionCookie = (secure: boolean) =>
  serializeCookie(SESSION_COOKIE, "", { path: "/", maxAgeSeconds: 0, secure });

export const authRoutes: ReadonlyArray<Route> = [
  {
    method: "GET",
    path: "/v1/auth/github/start",
    handle: (ctx) =>
      Effect.gen(function* () {
        const { secureCookies } = yield* CloudConfig;
        const signIn = yield* GithubSignIn;

        return yield* respondWith(signIn.start(ctx.url.searchParams.get("return")), (started) =>
          redirect(started.authorizeUrl, [
            serializeCookie(OAUTH_STATE_COOKIE, started.stateCookie, {
              path: STATE_COOKIE_PATH,
              maxAgeSeconds: STATE_MAX_AGE_SECONDS,
              secure: secureCookies,
            }),
          ]),
        );
      }),
  },
  {
    method: "GET",
    path: "/v1/auth/github/callback",
    handle: (ctx) =>
      Effect.gen(function* () {
        const { publicUrl, secureCookies } = yield* CloudConfig;
        const signIn = yield* GithubSignIn;
        const completed = signIn.complete({
          code: ctx.url.searchParams.get("code"),
          state: ctx.url.searchParams.get("state"),
          stateCookie: readCookie(ctx.request, OAUTH_STATE_COOKIE),
        });

        return yield* respondWith(completed, ({ sessionToken, returnPath }) =>
          redirect(`${publicUrl}${returnPath}`, [
            serializeCookie(OAUTH_STATE_COOKIE, "", {
              path: STATE_COOKIE_PATH,
              maxAgeSeconds: 0,
              secure: secureCookies,
            }),
            serializeCookie(SESSION_COOKIE, sessionToken, {
              path: "/",
              maxAgeSeconds: SESSION_MAX_AGE_SECONDS,
              secure: secureCookies,
            }),
          ]),
        );
      }),
  },
  {
    method: "POST",
    path: "/v1/auth/device/start",
    rateLimit: "deviceStart",
    handle: () =>
      Effect.gen(function* () {
        const device = yield* DeviceAuthService;

        return yield* respond(device.start());
      }),
  },
  {
    method: "POST",
    path: "/v1/auth/device/poll",
    rateLimit: "devicePoll",
    handle: (ctx) =>
      Effect.gen(function* () {
        const device = yield* DeviceAuthService;
        const polled = readJson(ctx.request, DevicePollRequest).pipe(
          Effect.flatMap((body) => device.poll(body.deviceCode)),
        );

        return yield* respond(polled);
      }),
  },
  {
    method: "POST",
    path: "/v1/auth/device/approve",
    handle: (ctx) =>
      Effect.gen(function* () {
        const device = yield* DeviceAuthService;
        const approved = Effect.gen(function* () {
          const user = yield* requireUser(ctx);
          const body = yield* readJson(ctx.request, DeviceApproveRequest);

          return yield* device.approve({ user, clientIp: ctx.clientIp }, body.userCode);
        });

        return yield* respondEmpty(approved);
      }),
  },
  {
    method: "GET",
    path: "/v1/auth/me",
    handle: (ctx) =>
      Effect.gen(function* () {
        const hasher = yield* AccountHasher;
        const me = requireUser(ctx).pipe(
          Effect.map((user) => ({ user, accountHash: hasher.hashOf(user.id) })),
        );

        return yield* respond(me);
      }),
  },
  {
    method: "POST",
    path: "/v1/auth/password/signup",
    rateLimit: "passwordSignUp",
    handle: (ctx) =>
      Effect.gen(function* () {
        const passwords = yield* PasswordAuth;
        const signedUp = readJson(ctx.request, PasswordSignUpRequest).pipe(
          Effect.flatMap(passwords.signUp),
        );

        return yield* respond(signedUp, 201);
      }),
  },
  {
    method: "POST",
    path: "/v1/auth/password/login",
    rateLimit: "passwordSignIn",
    handle: (ctx) =>
      Effect.gen(function* () {
        const passwords = yield* PasswordAuth;
        const signedIn = readJson(ctx.request, PasswordSignInRequest).pipe(
          Effect.flatMap(passwords.signIn),
        );

        return yield* respond(signedIn);
      }),
  },
  {
    method: "POST",
    path: "/v1/auth/logout",
    handle: (ctx) =>
      Effect.gen(function* () {
        const { secureCookies } = yield* CloudConfig;
        const accounts = yield* AccountService;
        const loggedOut = Effect.gen(function* () {
          const token = yield* sessionCredential(ctx);
          yield* accounts.authenticate(token);
          yield* accounts.revokeSession(token);
        });

        return yield* respondWith(loggedOut, () =>
          withCookies(new Response(null, { status: 204 }), [clearSessionCookie(secureCookies)]),
        );
      }),
  },
  {
    method: "DELETE",
    path: "/v1/account",
    handle: (ctx) =>
      Effect.gen(function* () {
        const { secureCookies } = yield* CloudConfig;
        const accounts = yield* AccountService;
        const deleted = requireUser(ctx).pipe(
          Effect.flatMap((user) => accounts.deleteAccount(user.id)),
        );

        return yield* respondWith(deleted, () =>
          withCookies(new Response(null, { status: 204 }), [clearSessionCookie(secureCookies)]),
        );
      }),
  },
];
