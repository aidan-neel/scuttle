import type { DevicePlatform } from "@scuttle/contracts";
import { AvccDemuxer, avcCodecString } from "./avcc.ts";
import { type DeviceHubTarget, hubHttpUrl } from "./deviceApi.ts";

export type TransportKind = "webrtc" | "avcc" | "mjpeg";

export interface TransportSupport {
  readonly webrtc: boolean;
  readonly webcodecs: boolean;
}

export interface IceServer {
  readonly urls: string | ReadonlyArray<string>;
  readonly username?: string;
  readonly credential?: string;
}

/** What the hub's `/api` says about its stream; `transport` is null when it names none. */
export interface HubStreamInfo {
  readonly transport: TransportKind | null;
  readonly iceServers: ReadonlyArray<IceServer>;
}

export const NO_STREAM_INFO: HubStreamInfo = { transport: null, iceServers: [] };

/**
 * Transports to try in order. WebRTC first, then H.264 over WebCodecs, then MJPEG,
 * which works anywhere an `<img>` does, such as a plain-HTTP origin without WebCodecs.
 */
export const planTransports = (
  platform: DevicePlatform,
  support: TransportSupport,
  info: HubStreamInfo,
): ReadonlyArray<TransportKind> => {
  if (info.transport === "webrtc") return support.webrtc ? ["webrtc"] : [];
  if (platform === "android") return support.webrtc ? ["webrtc"] : [];
  if (info.transport === "mjpeg") return ["mjpeg"];
  const plan: Array<TransportKind> = [];
  if (support.webrtc && info.transport === null) plan.push("webrtc");
  if (support.webcodecs) plan.push("avcc");
  plan.push("mjpeg");

  return plan;
};

export const detectTransportSupport = (): TransportSupport => ({
  webrtc: typeof globalThis.RTCPeerConnection === "function",
  webcodecs:
    typeof globalThis.VideoDecoder === "function" &&
    typeof globalThis.EncodedVideoChunk === "function",
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const TRANSPORTS: ReadonlyArray<string> = ["webrtc", "avcc", "mjpeg"];
const isTransportKind = (value: unknown): value is TransportKind =>
  typeof value === "string" && TRANSPORTS.includes(value);

/** Reads serve-sim's `streamSettings` (or `stream`) from an `/api` reply. */
export const parseHubStreamInfo = (payload: unknown): HubStreamInfo => {
  if (!isRecord(payload)) return NO_STREAM_INFO;
  const settings = payload.streamSettings ?? payload.stream;
  if (!isRecord(settings)) return NO_STREAM_INFO;
  const servers = Array.isArray(settings.iceServers) ? settings.iceServers : [];
  const iceServers = servers.flatMap((server): Array<IceServer> => {
    if (!isRecord(server)) return [];
    const { urls, username, credential } = server;
    const valid =
      typeof urls === "string" ||
      (Array.isArray(urls) && urls.every((url) => typeof url === "string"));
    if (!valid) return [];
    return [
      {
        urls,
        ...(typeof username === "string" ? { username } : {}),
        ...(typeof credential === "string" ? { credential } : {}),
      },
    ];
  });

  return { transport: isTransportKind(settings.transport) ? settings.transport : null, iceServers };
};

export type TransportFailure = "unsupported" | "dropped" | "unauthorized";

export interface TransportEvents {
  readonly onFrame: (width: number, height: number) => void;
  readonly onFailure: (failure: TransportFailure, detail: string) => void;
}

export interface VideoTransport {
  readonly kind: TransportKind;
  readonly element: HTMLElement;
  readonly stop: () => void;
}

export type TransportFactory = (
  target: DeviceHubTarget,
  info: HubStreamInfo,
  events: TransportEvents,
) => VideoTransport;

const fillStyle = (element: HTMLElement) => {
  element.style.cssText = "display:block;width:100%;height:100%;object-fit:fill;";
  element.setAttribute("draggable", "false");
};

const FRAME_POLL_MS = 250;

const failureForStatus = (status: number): TransportFailure =>
  status === 401 || status === 403
    ? "unauthorized"
    : status === 409 || status >= 500
      ? "dropped"
      : "unsupported";

export const startMjpeg: TransportFactory = (target, _info, events) => {
  const image = document.createElement("img");
  fillStyle(image);
  image.alt = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let width = 0;
  let height = 0;
  const poll = () => {
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      if (image.naturalWidth !== width || image.naturalHeight !== height) {
        width = image.naturalWidth;
        height = image.naturalHeight;
        events.onFrame(width, height);
      }
    }
    timer = setTimeout(poll, FRAME_POLL_MS);
  };
  image.addEventListener("error", () =>
    events.onFailure("dropped", "The MJPEG stream stopped. Reconnecting…"),
  );
  image.src = hubHttpUrl(target, `/helper/${encodeURIComponent(target.deviceId)}/stream.mjpeg`);
  poll();

  return {
    kind: "mjpeg",
    element: image,
    stop: () => {
      if (timer !== null) clearTimeout(timer);
      image.removeAttribute("src");
    },
  };
};

const STALL_MS = 15_000;

export const startAvcc: TransportFactory = (target, _info, events) => {
  const canvas = document.createElement("canvas");
  fillStyle(canvas);
  const context = canvas.getContext("2d");
  const controller = new AbortController();
  const demuxer = new AvccDemuxer();
  let decoder: VideoDecoder | null = null;
  let waitingForKey = true;
  let stopped = false;
  let timestamp = 0;

  const paint = (source: CanvasImageSource, width: number, height: number) => {
    if (stopped || context === null) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.drawImage(source, 0, 0, width, height);
    events.onFrame(width, height);
  };
  const fail = (failure: TransportFailure, detail: string) => {
    if (stopped) return;
    stopped = true;
    controller.abort();
    events.onFailure(failure, detail);
  };
  const configure = async (record: Uint8Array) => {
    const config: VideoDecoderConfig = {
      codec: avcCodecString(record),
      description: record,
      optimizeForLatency: true,
    };
    const support = await VideoDecoder.isConfigSupported(config).catch(() => null);
    if (support?.supported !== true) {
      fail("unsupported", `This browser cannot decode ${config.codec}.`);
      return;
    }
    decoder?.close();
    decoder = new VideoDecoder({
      output: (frame) => {
        try {
          paint(frame, frame.displayWidth, frame.displayHeight);
        } finally {
          frame.close();
        }
      },
      error: () => fail("dropped", "The video decoder stopped. Reconnecting…"),
    });
    decoder.configure(config);
    waitingForKey = true;
  };
  const decode = (key: boolean, data: Uint8Array) => {
    if (decoder?.state !== "configured" || (waitingForKey && !key)) return;
    waitingForKey = false;
    decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp, data }));
    timestamp += 16_667;
  };
  const read = async () => {
    const path = `/helper/${encodeURIComponent(target.deviceId)}/stream.avcc`;
    const response = await fetch(hubHttpUrl(target, path), { signal: controller.signal });
    if (!response.ok || response.body === null) {
      await response.body?.cancel();
      fail(failureForStatus(response.status), `The H.264 stream answered ${response.status}.`);
      return;
    }
    const reader = response.body.getReader();
    for (;;) {
      const stall = setTimeout(
        () => fail("dropped", "The stream stalled. Reconnecting…"),
        STALL_MS,
      );
      const { done, value } = await reader.read().finally(() => clearTimeout(stall));
      if (done || stopped) break;
      for (const chunk of demuxer.push(value)) {
        if (chunk.type === "description") await configure(chunk.payload);
        else if (chunk.type === "keyframe" || chunk.type === "delta")
          decode(chunk.type === "keyframe", chunk.payload);
        else if (chunk.type === "seed") {
          const bitmap = await createImageBitmap(new Blob([chunk.payload as BlobPart]));
          paint(bitmap, bitmap.width, bitmap.height);
          bitmap.close();
        } else if (chunk.type === "end") fail("unsupported", "The device session ended.");
      }
    }
    fail("dropped", "The H.264 stream ended. Reconnecting…");
  };
  void read().catch((cause: unknown) =>
    fail("dropped", cause instanceof Error ? cause.message : "The H.264 stream failed."),
  );

  return {
    kind: "avcc",
    element: canvas,
    stop: () => {
      stopped = true;
      controller.abort();
      if (decoder !== null && decoder.state !== "closed") decoder.close();
    },
  };
};

const ICE_TIMEOUT_MS = 2_000;

const sessionId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const iceGathered = (connection: RTCPeerConnection) =>
  new Promise<void>((resolve) => {
    if (connection.iceGatheringState === "complete") return resolve();
    const done = () => {
      clearTimeout(timer);
      connection.removeEventListener("icegatheringstatechange", changed);
      resolve();
    };
    const changed = () => {
      if (connection.iceGatheringState === "complete") done();
    };
    const timer = setTimeout(done, ICE_TIMEOUT_MS);
    connection.addEventListener("icegatheringstatechange", changed);
  });

export const startWebRtc: TransportFactory = (target, info, events) => {
  const video = document.createElement("video");
  fillStyle(video);
  video.muted = true;
  video.playsInline = true;
  const id = sessionId();
  const device = encodeURIComponent(target.deviceId);
  const signalUrl = (action: "offer" | "close") =>
    target.platform === "ios"
      ? hubHttpUrl(target, `/helper/${device}/webrtc/${action}`)
      : hubHttpUrl(target, `/webrtc/${action}`, { device: target.deviceId });
  const connection = new RTCPeerConnection({
    iceServers: info.iceServers.map((server) => ({
      ...server,
      urls: typeof server.urls === "string" ? server.urls : [...server.urls],
    })),
  });
  let stopped = false;
  const fail = (failure: TransportFailure, detail: string) => {
    if (stopped) return;
    stop();
    events.onFailure(failure, detail);
  };
  const reportSize = () => {
    if (video.videoWidth > 0) events.onFrame(video.videoWidth, video.videoHeight);
  };
  video.addEventListener("loadeddata", reportSize);
  video.addEventListener("resize", reportSize);
  const transceiver = connection.addTransceiver("video", { direction: "recvonly" });
  const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs ?? [];
  const isH264 = (codec: RTCRtpCodec) => codec.mimeType.toLowerCase() === "video/h264";
  if (codecs.length > 0) {
    transceiver.setCodecPreferences([
      ...codecs.filter(isH264),
      ...codecs.filter((c) => !isH264(c)),
    ]);
  }
  connection.addEventListener("track", (event) => {
    video.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    void video.play().catch(() => undefined);
  });
  connection.addEventListener("connectionstatechange", () => {
    if (connection.connectionState === "failed") fail("dropped", "WebRTC disconnected.");
  });
  const negotiate = async () => {
    await connection.setLocalDescription(await connection.createOffer());
    await iceGathered(connection);
    if (stopped) return;
    const response = await fetch(signalUrl("offer"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "offer",
        sdp: connection.localDescription?.sdp,
        sessionId: id,
        codec: "h264",
      }),
    });
    if (!response.ok) {
      fail(failureForStatus(response.status), `The WebRTC offer answered ${response.status}.`);
      return;
    }
    const answer: unknown = await response.json();
    if (!isRecord(answer) || answer.type !== "answer" || typeof answer.sdp !== "string") {
      fail("unsupported", "The device hub sent an unreadable WebRTC answer.");
      return;
    }
    if (!stopped) await connection.setRemoteDescription({ type: "answer", sdp: answer.sdp });
  };
  void negotiate().catch((cause: unknown) =>
    fail("unsupported", cause instanceof Error ? cause.message : "WebRTC negotiation failed."),
  );

  function stop() {
    if (stopped) return;
    stopped = true;
    connection.close();
    video.srcObject = null;
    void fetch(signalUrl("close"), {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: id }),
    }).catch(() => undefined);
  }

  return { kind: "webrtc", element: video, stop };
};

export const DEFAULT_TRANSPORTS: Readonly<Record<TransportKind, TransportFactory>> = {
  webrtc: startWebRtc,
  avcc: startAvcc,
  mjpeg: startMjpeg,
};
