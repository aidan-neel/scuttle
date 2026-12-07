import { randomBytes } from "node:crypto";
import type { CloudUser, PairingCode } from "@scuttle/contracts";
import faviconSvg from "../../../../design/logo/favicon.svg" with { type: "text" };
import lockupSvg from "../../../../design/logo/lockup.svg" with { type: "text" };
import type { PendingMachine } from "../services/PairingService.ts";

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const STYLE = `
:root { color-scheme: light dark; --fg: #1d1d1f; --bg: #fbfbfa; --muted: #6b6b70; --line: #d8d8dc; --accent: #2f5d50; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececee; --bg: #141416; --muted: #9a9aa2; --line: #34343a; --accent: #8cc7b4; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 40rem; margin: 0 auto; padding: 3rem 1rem; }
.brand { display: inline-flex; margin-bottom: 2rem; color: var(--fg); }
.brand svg { height: 1.5rem; width: auto; }
h1 { font-size: 1.5rem; margin: 0 0 1rem; }
p, li { color: var(--fg); }
.muted { color: var(--muted); }
.code { font: 600 2rem/1.2 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 0.12em; margin: 1.5rem 0; }
a { color: var(--accent); }
button, .button { display: inline-block; font: inherit; font-weight: 600; padding: 0.6rem 1.2rem; border-radius: 0.5rem; border: 1px solid var(--accent); background: var(--accent); color: var(--bg); text-decoration: none; cursor: pointer; }
button:disabled { opacity: 0.6; cursor: default; }
input { font: inherit; padding: 0.5rem 0.6rem; border-radius: 0.4rem; border: 1px solid var(--line); background: transparent; color: inherit; width: 100%; max-width: 20rem; }
label { display: block; font-weight: 600; margin: 1rem 0 0.35rem; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
table { border-collapse: collapse; width: 100%; font-size: 0.9rem; }
th, td { border-bottom: 1px solid var(--line); padding: 0.4rem; text-align: left; vertical-align: top; }
code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.9em; }
`;

const FAVICON_HREF = `data:image/svg+xml,${encodeURIComponent(faviconSvg)}`;

const BRAND = `<a class="brand" href="https://usescuttle.com">${lockupSvg.trim()}</a>`;

const APPROVE_SCRIPT = `
const form = document.getElementById("approve");
const status = document.getElementById("status");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  const body = { [form.dataset.field]: form.dataset.code };
  const name = form.elements.namedItem("name");
  if (name && name.value.trim() !== "") body.name = name.value.trim();
  button.disabled = true;
  status.textContent = "Approving…";
  try {
    const response = await fetch(form.dataset.endpoint, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      status.textContent = form.dataset.done;
      form.hidden = true;
      return;
    }
    const data = await response.json().catch(() => ({}));
    status.textContent = data.error || "Approval failed. Check the code and try again.";
  } catch {
    status.textContent = "Could not reach Scuttle Cloud. Check your connection and try again.";
  }
  button.disabled = false;
});
`;

export interface Page {
  readonly html: string;
  readonly nonce: string;
}

const page = (title: string, body: string, script: string | null): Page => {
  const nonce = randomBytes(16).toString("base64");
  const scriptTag = script === null ? "" : `<script nonce="${nonce}">${script}</script>`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)} · Scuttle Cloud</title>
<link rel="icon" type="image/svg+xml" href="${FAVICON_HREF}">
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
${BRAND}
${body}
</main>
${scriptTag}
</body>
</html>`;

  return { html, nonce };
};

export const contentSecurityPolicy = (nonce: string): string =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "img-src data:",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

/** The pending pairing a signed-in `/pair` visitor is about to approve, or why there is none. */
export type PairingLookup =
  | { readonly kind: "found"; readonly machine: PendingMachine }
  | { readonly kind: "missing"; readonly message: string };

export interface ApprovePageInput {
  readonly kind: "pair" | "device";
  readonly code: PairingCode | null;
  readonly user: CloudUser | null;
  readonly signInUrl: string;
  /** Set only for `/pair` with a signed-in user and a well-formed code. */
  readonly pairing: PairingLookup | null;
}

const COPY = {
  pair: {
    title: "Link a machine",
    intro:
      "Approve this code to link the machine that ran <code>scuttle pair</code> to your account.",
    endpoint: "/v1/environments/pair/approve",
    field: "code",
    done: "Machine linked. It finishes pairing within a few seconds.",
  },
  device: {
    title: "Sign in to Scuttle",
    intro: "Approve this code to sign in the Scuttle app that showed it.",
    endpoint: "/v1/auth/device/approve",
    field: "userCode",
    done: "Signed in. Return to Scuttle to continue.",
  },
} as const;

const codeEntryForm = (kind: ApprovePageInput["kind"]) => `
<form method="get" action="/${kind}">
<label for="code">Code</label>
<input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX" required>
<p><button type="submit">Continue</button></p>
</form>`;

const machineDetails = (machine: PendingMachine) => `
<table>
<tr><th scope="row">Machine</th><td>${escapeHtml(machine.name)}</td></tr>
<tr><th scope="row">Hostname</th><td>${escapeHtml(machine.hostname)}</td></tr>
<tr><th scope="row">OS</th><td>${escapeHtml(machine.os)}</td></tr>
<tr><th scope="row">Architecture</th><td>${escapeHtml(machine.arch)}</td></tr>
</table>
<p>Only approve if this is your machine and the code matches the one on its screen.</p>`;

const approveForm = (input: ApprovePageInput, code: PairingCode, user: CloudUser) => {
  const copy = COPY[input.kind];
  const nameField =
    input.kind === "pair"
      ? `<label for="name">Name for this machine (optional)</label>
<input id="name" name="name" maxlength="100" autocomplete="off">`
      : "";
  const check =
    input.pairing?.kind === "found"
      ? machineDetails(input.pairing.machine)
      : "<p>Only approve if this code matches the one on your screen.</p>";

  return `
<p class="muted">Signed in as <strong>${escapeHtml(user.login)}</strong>.</p>
<p class="code" aria-label="Code ${escapeHtml(code.split("").join(" "))}">${escapeHtml(code)}</p>
${check}
<form id="approve" data-endpoint="${copy.endpoint}" data-field="${copy.field}" data-code="${escapeHtml(code)}" data-done="${escapeHtml(copy.done)}">
${nameField}
<p><button type="submit">Approve</button></p>
</form>
<p id="status" role="status" aria-live="polite"></p>`;
};

const EMAIL_PAIR_HINT = `
<p>Signed up with an email and password? Enter this code in Scuttle under Settings → Cloud &amp; Account instead.</p>`;

export const approvePage = (input: ApprovePageInput): Page => {
  const copy = COPY[input.kind];
  const heading = `<h1>${copy.title}</h1>\n<p>${copy.intro}</p>`;
  if (input.code === null) return page(copy.title, `${heading}${codeEntryForm(input.kind)}`, null);
  if (input.user === null) {
    const signIn = `
<p class="code">${escapeHtml(input.code)}</p>
<p><a class="button" href="${escapeHtml(input.signInUrl)}">Sign in with GitHub</a></p>${input.kind === "pair" ? EMAIL_PAIR_HINT : ""}`;

    return page(copy.title, `${heading}${signIn}`, null);
  }
  if (input.pairing?.kind === "missing") {
    const missing = `<p role="alert">${escapeHtml(input.pairing.message)}</p>`;

    return page(copy.title, `${heading}${missing}${codeEntryForm(input.kind)}`, null);
  }

  return page(
    copy.title,
    `${heading}${approveForm(input, input.code, input.user)}`,
    APPROVE_SCRIPT,
  );
};

/** `markdownHtml` comes from the repository's own PRIVACY.md, not from requests. */
export const privacyPage = (markdownHtml: string): Page => page("Privacy", markdownHtml, null);
