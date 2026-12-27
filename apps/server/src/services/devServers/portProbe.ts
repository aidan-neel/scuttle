import * as net from "node:net";

export const probePort = (port: number, host = "127.0.0.1", timeoutMs = 500): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const finish = (listening: boolean) => {
      socket.destroy();
      resolve(listening);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });

export type LocalHost = "127.0.0.1" | "localhost";

/** The loopback host a port answers on. Vite and others bind only ::1 where localhost resolves to it. */
export const findListeningHost = async (port: number): Promise<LocalHost | null> => {
  const [ipv4, ipv6] = await Promise.all([probePort(port), probePort(port, "::1")]);
  if (ipv4) return "127.0.0.1";

  return ipv6 ? "localhost" : null;
};
