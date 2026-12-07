import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type DeviceHubTarget, hubHttpUrl, hubWsUrl } from "./deviceApi.ts";
import {
  type DeviceInputEvent,
  type DeviceOrientation,
  type DeviceScreen,
  encodeInput,
  type FrameRect,
  type HardwareButton,
  IOS_TAG,
  type NormalizedPoint,
  nextOrientation,
  readTagged,
  type TouchPhase,
  toRawPoint,
  wheelSwipe,
} from "./deviceInput.ts";
import {
  DEFAULT_TRANSPORTS,
  detectTransportSupport,
  type HubStreamInfo,
  NO_STREAM_INFO,
  parseHubStreamInfo,
  planTransports,
  type TransportFactory,
  type TransportFailure,
  type TransportKind,
  type TransportSupport,
  type VideoTransport,
} from "./deviceVideo.ts";

export type StreamStatus = "idle" | "connecting" | "streaming" | "reconnecting" | "error";

export interface DeviceStreamState {
  readonly status: StreamStatus;
  readonly detail: string | null;
  readonly transport: TransportKind | null;
  readonly surface: HTMLElement | null;
  readonly screen: DeviceScreen | null;
  readonly inputConnected: boolean;
}

export const IDLE_STREAM: DeviceStreamState = {
  status: "idle",
  detail: null,
  transport: null,
  surface: null,
  screen: null,
  inputConnected: false,
};

export interface SocketLike {
  binaryType: BinaryType;
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(code?: number): void;
}

export interface DeviceStreamDeps {
  readonly transports: Readonly<Record<TransportKind, TransportFactory>>;
  readonly support: TransportSupport;
  readonly probe: (target: DeviceHubTarget) => Promise<HubStreamInfo>;
  readonly openSocket: (url: string) => SocketLike;
  readonly retryDelayMs: (attempt: number) => number;
}

const MAX_RETRIES = 5;
const SOCKET_OPEN = 1;

const probeHub = async (target: DeviceHubTarget): Promise<HubStreamInfo> => {
  try {
    const response = await fetch(hubHttpUrl(target, "/api", { device: target.deviceId }), {
      cache: "no-store",
    });
    return response.ok ? parseHubStreamInfo(await response.json()) : NO_STREAM_INFO;
  } catch {
    return NO_STREAM_INFO;
  }
};

export const browserStreamDeps = (): DeviceStreamDeps => ({
  transports: DEFAULT_TRANSPORTS,
  support: detectTransportSupport(),
  probe: probeHub,
  openSocket: (url) => new WebSocket(url),
  retryDelayMs: (attempt) => Math.min(8_000, 500 * 2 ** attempt),
});

const ScreenConfig = Schema.Struct({
  width: Schema.Number.check(Schema.isGreaterThan(0)),
  height: Schema.Number.check(Schema.isGreaterThan(0)),
  orientation: Schema.Literals([
    "portrait",
    "portrait_upside_down",
    "landscape_left",
    "landscape_right",
  ]),
});
const decodeScreenConfig = Schema.decodeUnknownOption(ScreenConfig);

const frameScreen = (width: number, height: number): DeviceScreen => ({
  width,
  height,
  orientation: width > height ? "landscape_left" : "portrait",
});

const sameScreen = (a: DeviceScreen | null, b: DeviceScreen) =>
  a !== null && a.width === b.width && a.height === b.height && a.orientation === b.orientation;

export interface DeviceStreamClient {
  readonly getState: () => DeviceStreamState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly start: () => void;
  readonly stop: () => void;
  readonly touch: (phase: TouchPhase, point: NormalizedPoint) => void;
  readonly wheel: (point: NormalizedPoint, deltaX: number, deltaY: number, rect: FrameRect) => void;
  readonly key: (phase: "down" | "up", code: string, key: string) => void;
  readonly text: (text: string) => void;
  readonly button: (button: HardwareButton) => void;
  readonly rotate: () => void;
}

export const createDeviceStreamClient = (
  target: DeviceHubTarget,
  deps: DeviceStreamDeps = browserStreamDeps(),
): DeviceStreamClient => {
  const listeners = new Set<() => void>();
  let state = IDLE_STREAM;
  let running = false;
  let generation = 0;
  let plan: ReadonlyArray<TransportKind> = [];
  let planIndex = 0;
  let info = NO_STREAM_INFO;
  let video: VideoTransport | null = null;
  let videoRetries = 0;
  let socket: SocketLike | null = null;
  let socketRetries = 0;
  let inputAdmitted = false;
  let configScreen: DeviceScreen | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const set = (patch: Partial<DeviceStreamState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const later = (ms: number, run: () => void) => {
    const session = generation;
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (running && session === generation) run();
    }, ms);
    timers.add(timer);
  };

  const onFrame = (width: number, height: number) => {
    videoRetries = 0;
    const screen = configScreen ?? frameScreen(width, height);
    if (state.status === "streaming" && sameScreen(state.screen, screen)) return;
    set({ status: "streaming", detail: null, screen });
  };

  const onFailure = (kind: TransportKind, failure: TransportFailure, detail: string) => {
    if (!running || video?.kind !== kind) return;
    video.stop();
    video = null;
    if (failure === "unauthorized") {
      set({ status: "error", detail: "The device hub refused this session. Reopen the device." });
      return;
    }
    if (failure === "unsupported" && planIndex + 1 < plan.length) {
      planIndex += 1;
      startVideo();
      return;
    }
    if (failure === "unsupported" || videoRetries >= MAX_RETRIES) {
      set({ status: "error", detail, surface: null, transport: null });
      return;
    }
    set({ status: "reconnecting", detail });
    later(deps.retryDelayMs(videoRetries++), startVideo);
  };

  function startVideo() {
    const kind = plan[planIndex];
    if (kind === undefined) {
      set({ status: "error", detail: "This browser cannot play this device's video stream." });
      return;
    }
    const transport = deps.transports[kind](target, info, {
      onFrame: (width, height) => {
        if (video === transport) onFrame(width, height);
      },
      onFailure: (failure, detail) => {
        if (video === transport) onFailure(kind, failure, detail);
      },
    });
    video = transport;
    set({ transport: kind, surface: transport.element });
  }

  const onSocketMessage = (data: unknown) => {
    if (target.platform !== "ios" || !(data instanceof ArrayBuffer)) return;
    const message = readTagged(new Uint8Array(data));
    if (message?.tag === IOS_TAG.inputAdmitted) {
      inputAdmitted = true;
      set({ inputConnected: true });
    } else if (message?.tag === IOS_TAG.screenConfig) {
      const config = decodeScreenConfig(message.payload);
      if (Option.isNone(config)) return;
      const { width, height, orientation } = config.value;
      configScreen = { width, height, orientation };
      set({ screen: configScreen });
    }
  };

  function connectInput() {
    const ios = target.platform === "ios";
    const url = hubWsUrl(
      target,
      ios ? "/helper/ws" : "/ws",
      ios ? { device: target.deviceId } : { device: target.deviceId, video: "0" },
    );
    const ws = deps.openSocket(url);
    ws.binaryType = "arraybuffer";
    socket = ws;
    inputAdmitted = !ios;
    ws.onopen = () => {
      if (socket !== ws) return;
      socketRetries = 0;
      if (!ios) set({ inputConnected: true });
    };
    ws.onmessage = (event) => {
      if (socket === ws) onSocketMessage(event.data);
    };
    ws.onerror = () => ws.close();
    ws.onclose = (event) => {
      if (socket !== ws) return;
      socket = null;
      inputAdmitted = false;
      set({ inputConnected: false });
      if (!running) return;
      if (event.code === 4001) {
        set({ status: "error", detail: event.reason || "The device session ended." });
        return;
      }
      if (socketRetries < MAX_RETRIES) later(deps.retryDelayMs(socketRetries++), connectInput);
    };
  }

  const start = () => {
    if (running) return;
    running = true;
    generation += 1;
    set({ ...IDLE_STREAM, status: "connecting" });
    const session = generation;
    void deps.probe(target).then((probed) => {
      if (!running || session !== generation) return;
      info = probed;
      plan = planTransports(target.platform, deps.support, info);
      planIndex = 0;
      videoRetries = 0;
      socketRetries = 0;
      startVideo();
      connectInput();
    });
  };

  const stop = () => {
    if (!running) return;
    running = false;
    generation += 1;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    video?.stop();
    video = null;
    const closing = socket;
    socket = null;
    closing?.close(1000);
    configScreen = null;
    set(IDLE_STREAM);
  };

  const send = (event: DeviceInputEvent) => {
    if (!running || !inputAdmitted || socket?.readyState !== SOCKET_OPEN) return;
    for (const frame of encodeInput(target.platform, event)) socket.send(frame);
  };
  const touch = (phase: TouchPhase, point: NormalizedPoint) =>
    send({ kind: "touch", phase, point: toRawPoint(point, state.screen) });

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    stop,
    touch,
    wheel: (point, deltaX, deltaY, rect) => {
      const path = wheelSwipe(point, deltaX, deltaY, rect);
      path.forEach((step, index) =>
        touch(index === 0 ? "begin" : index === path.length - 1 ? "end" : "move", step),
      );
    },
    key: (phase, code, key) => send({ kind: "key", phase, code, key }),
    text: (text) => send({ kind: "text", text }),
    button: (button) => send({ kind: "button", button }),
    rotate: () => {
      const current: DeviceOrientation = state.screen?.orientation ?? "portrait";
      send({ kind: "orientation", orientation: nextOrientation(current) });
    },
  };
};
