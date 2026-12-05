export interface FakeGl {
  readonly times: number[];
  readonly draws: { count: number };
  readonly sources: string[];
  readonly uploads: unknown[][];
  readonly context: object;
}

export const createFakeGl = (): FakeGl => {
  const times: number[] = [];
  const draws = { count: 0 };
  const sources: string[] = [];
  const uploads: unknown[][] = [];
  const locations = new Map<object, string>();
  const handlers: Record<string, (...args: unknown[]) => unknown> = {
    drawArrays: () => {
      draws.count += 1;
    },
    getExtension: () => ({ loseContext: () => undefined }),
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getUniformLocation: (_program, name) => {
      const location = {};
      locations.set(location, String(name));
      return location;
    },
    isContextLost: () => false,
    shaderSource: (_shader, source) => {
      sources.push(String(source));
    },
    texImage2D: (...args) => {
      uploads.push(args);
    },
    uniform1f: (location, value) => {
      if (
        typeof location === "object" &&
        location !== null &&
        locations.get(location) === "u_time"
      ) {
        times.push(Number(value));
      }
    },
  };
  const context = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== "string") {
          return undefined;
        }
        if (/^[A-Z0-9_]+$/.test(property)) {
          return 1;
        }

        return handlers[property] ?? (() => ({}));
      },
    },
  );

  return { context, draws, sources, times, uploads };
};
