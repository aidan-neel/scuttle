import { highlightLines } from "./codeHighlightEngine.ts";
import type { HighlightJobMessage, HighlightResultMessage } from "./codeHighlightProtocol.ts";

const reply = (message: HighlightResultMessage) => self.postMessage(message);

self.addEventListener("message", (event: MessageEvent<HighlightJobMessage>) => {
  const { id, request } = event.data;
  highlightLines(request).then(
    (lines) => reply({ id, lines }),
    () => reply({ id, lines: null }),
  );
});
