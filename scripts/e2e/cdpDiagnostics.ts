import type { CdpClient } from "../../apps/server/src/services/browser/cdpClient.ts";
import { isRecord, optString } from "./json.ts";

export interface ConsoleEntry {
  readonly level: string;
  readonly text: string;
}

export interface NetworkFailure {
  readonly url: string;
  readonly method: string;
  readonly reason: string;
}

export interface Diagnostics {
  readonly console: ConsoleEntry[];
  readonly pageErrors: string[];
  readonly network: NetworkFailure[];
  readonly webSockets: { opened: string[]; closed: string[]; framesIn: number; framesOut: number };
}

const remoteObjectText = (arg: unknown): string => {
  if (!isRecord(arg)) return "";
  const value = arg.value;
  if (typeof value === "string") return value;
  if (value !== undefined) return JSON.stringify(value);
  return optString(arg, "description") ?? optString(arg, "type") ?? "";
};

export const recordDiagnostics = (cdp: CdpClient, diagnostics: Diagnostics) => {
  const requests = new Map<string, { url: string; method: string }>();
  cdp.on("Runtime.consoleAPICalled", (params) => {
    const level = typeof params.type === "string" ? params.type : "log";
    const args = Array.isArray(params.args) ? params.args : [];
    diagnostics.console.push({ level, text: args.map(remoteObjectText).join(" ") });
  });
  cdp.on("Runtime.exceptionThrown", (params) => {
    const details = isRecord(params.exceptionDetails) ? params.exceptionDetails : {};
    const text = remoteObjectText(details.exception) || optString(details, "text") || "error";
    diagnostics.pageErrors.push(text);
  });
  cdp.on("Network.requestWillBeSent", (params) => {
    const request = isRecord(params.request) ? params.request : {};
    const id = typeof params.requestId === "string" ? params.requestId : "";
    requests.set(id, {
      url: optString(request, "url") ?? "",
      method: optString(request, "method") ?? "GET",
    });
  });
  cdp.on("Network.responseReceived", (params) => {
    const response = isRecord(params.response) ? params.response : {};
    const status = typeof response.status === "number" ? response.status : 0;
    if (status < 400) return;
    const id = typeof params.requestId === "string" ? params.requestId : "";
    const request = requests.get(id);
    diagnostics.network.push({
      url: optString(response, "url") ?? request?.url ?? "",
      method: request?.method ?? "GET",
      reason: `HTTP ${status}`,
    });
  });
  cdp.on("Network.loadingFailed", (params) => {
    if (params.canceled === true) return;
    const id = typeof params.requestId === "string" ? params.requestId : "";
    const request = requests.get(id);
    diagnostics.network.push({
      url: request?.url ?? "",
      method: request?.method ?? "GET",
      reason: optString(params, "errorText") ?? "failed",
    });
  });
  cdp.on("Network.webSocketCreated", (params) => {
    diagnostics.webSockets.opened.push(optString(params, "url") ?? "");
  });
  cdp.on("Network.webSocketClosed", (params) => {
    diagnostics.webSockets.closed.push(optString(params, "requestId") ?? "");
  });
  cdp.on("Network.webSocketFrameReceived", () => {
    diagnostics.webSockets.framesIn += 1;
  });
  cdp.on("Network.webSocketFrameSent", () => {
    diagnostics.webSockets.framesOut += 1;
  });
};
