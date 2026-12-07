import { createHash } from "node:crypto";
import {
  AuthMeResponse,
  ChangePasswordRequest,
  ChangePasswordResponse,
  type CloudUser,
  CloudUserId,
  normalizeEmail,
  PasswordAuthResponse,
  PasswordSignInRequest,
  PasswordSignUpRequest,
  PutSettingsRequest,
  SettingsConflict,
  SettingsSnapshot,
  UpdateProfileRequest,
  UpdateProfileResponse,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { bearerToken, decodeBody, jsonError, randomHex } from "./connectStubHttp.ts";

interface StubAccount {
  user: Omit<CloudUser, "hasPassword">;
  password: string | null;
  settings: SettingsSnapshot;
}

type Route = (request: Request) => Response | Promise<Response>;

const encodeAuth = Schema.encodeSync(PasswordAuthResponse);
const encodeMe = Schema.encodeSync(AuthMeResponse);
const encodeProfile = Schema.encodeSync(UpdateProfileResponse);
const encodePasswordChange = Schema.encodeSync(ChangePasswordResponse);
const encodeSettings = Schema.encodeSync(SettingsSnapshot);
const encodeConflict = Schema.encodeSync(SettingsConflict);

const publicUser = ({ user, password }: StubAccount): CloudUser => ({
  ...user,
  hasPassword: password !== null,
});

const duplicateEmail = () => jsonError("An account with that email already exists.", 409);

const wrongPassword = () => jsonError("The current password is incorrect.", 401);

export const makeStubAccounts = () => {
  const accounts = new Map<string, StubAccount>();
  const sessions = new Map<string, string>();
  let nextUser = 1;

  const accountForToken = (token: string | null): StubAccount | null => {
    const userId = token === null ? undefined : sessions.get(token);

    return userId === undefined ? null : (accounts.get(userId) ?? null);
  };

  const accountForEmail = (email: string) =>
    [...accounts.values()].find((account) => account.user.email === email);

  const createAccount = (
    profile: Pick<CloudUser, "login" | "name" | "email" | "provider">,
    password: string | null,
  ) => {
    const account: StubAccount = {
      user: {
        ...profile,
        id: CloudUserId.make(`user_${nextUser++}`),
        avatarUrl: null,
        createdAt: new Date().toISOString(),
      },
      password,
      settings: { version: 0, settings: {}, updatedAt: null },
    };
    accounts.set(account.user.id, account);

    return account;
  };

  const openSession = (account: StubAccount) => {
    const sessionToken = `scs_${randomHex(24)}`;
    sessions.set(sessionToken, account.user.id);

    return sessionToken;
  };

  const authReply = (account: StubAccount) =>
    Response.json(encodeAuth({ sessionToken: openSession(account), user: publicUser(account) }));

  const authed =
    (run: (account: StubAccount, request: Request) => Response | Promise<Response>): Route =>
    (request) => {
      const account = accountForToken(bearerToken(request));

      return account === null ? jsonError("Sign in required.", 401) : run(account, request);
    };

  const signUp: Route = async (request) => {
    const body = await decodeBody(request, PasswordSignUpRequest);
    if (body === null) return jsonError("Invalid sign-up.", 400);

    const email = normalizeEmail(body.email);
    if (accountForEmail(email) !== undefined) return duplicateEmail();

    const login = email.slice(0, email.indexOf("@")).slice(0, 100);
    const profile = { login, name: body.name ?? null, email, provider: "email" } as const;

    return authReply(createAccount(profile, body.password));
  };

  const logIn: Route = async (request) => {
    const body = await decodeBody(request, PasswordSignInRequest);
    if (body === null) return jsonError("Invalid sign-in.", 400);

    const account = accountForEmail(normalizeEmail(body.email));
    if (account === undefined || account.password !== body.password) {
      return jsonError("Email or password is incorrect.", 401);
    }

    return authReply(account);
  };

  const logOut: Route = (request) => {
    const token = bearerToken(request);
    if (token !== null) sessions.delete(token);

    return new Response(null, { status: 204 });
  };

  const me = authed((account) => {
    const accountHash = createHash("sha256").update(account.user.id).digest("hex");

    return Response.json(encodeMe({ user: publicUser(account), accountHash }));
  });

  const deleteAccount = authed((account) => {
    accounts.delete(account.user.id);

    return new Response(null, { status: 204 });
  });

  const updateProfile = authed(async (account, request) => {
    const body = await decodeBody(request, UpdateProfileRequest);
    if (body === null) return jsonError("Invalid profile update.", 400);

    const email = body.email === undefined ? account.user.email : normalizeEmail(body.email);
    const emailChanged = email !== account.user.email;
    if (emailChanged && account.password !== null && body.currentPassword !== account.password) {
      return wrongPassword();
    }
    if (emailChanged && email !== null && accountForEmail(email) !== undefined) {
      return duplicateEmail();
    }
    account.user = {
      ...account.user,
      email,
      name: body.displayName === undefined ? account.user.name : body.displayName || null,
    };

    return Response.json(encodeProfile({ user: publicUser(account) }));
  });

  const changePassword = authed(async (account, request) => {
    const body = await decodeBody(request, ChangePasswordRequest);
    if (body === null) return jsonError("Invalid password change.", 400);
    if (account.password !== null && body.currentPassword !== account.password) {
      return wrongPassword();
    }
    account.password = body.newPassword;

    return Response.json(encodePasswordChange({ ok: true, user: publicUser(account) }));
  });

  const getSettings = authed((account) => Response.json(encodeSettings(account.settings)));

  const putSettings = authed(async (account, request) => {
    const body = await decodeBody(request, PutSettingsRequest);
    if (body === null) return jsonError("Invalid settings.", 400);

    const current = account.settings;
    if (body.baseVersion !== current.version) {
      const conflict = { error: "Settings changed on another device.", current };

      return Response.json(encodeConflict(conflict), { status: 409 });
    }
    account.settings = {
      version: current.version + 1,
      settings: body.settings,
      updatedAt: new Date().toISOString(),
    };

    return Response.json(encodeSettings(account.settings));
  });

  const routes = new Map<string, Route>([
    ["POST /v1/auth/password/signup", signUp],
    ["POST /v1/auth/password/login", logIn],
    ["POST /v1/auth/password/change", changePassword],
    ["POST /v1/auth/logout", logOut],
    ["GET /v1/auth/me", me],
    ["PATCH /v1/auth/profile", updateProfile],
    ["DELETE /v1/account", deleteAccount],
    ["GET /v1/settings", getSettings],
    ["PUT /v1/settings", putSettings],
  ]);

  return {
    route: (method: string, pathname: string) => routes.get(`${method} ${pathname}`),
    userForToken: (token: string | null) => accountForToken(token)?.user ?? null,
    signIn: (login: string) => {
      const profile = { login, name: null, email: null, provider: "github" } as const;

      return { sessionToken: openSession(createAccount(profile, null)) };
    },
  };
};
