export type AssistantStreamEvent = "delta" | "meta" | "done" | "error";

export type AssistantStreamFrame = {
  event: AssistantStreamEvent;
  data: Record<string, unknown>;
};

/** Formats one Server-Sent Events frame. */
export function formatSseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Parses one Server-Sent Events frame into its event name and payload. */
function parseSseFrame(frame: string): AssistantStreamFrame | null {
  let event = "message";
  const dataLines: string[] = [];

  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0) return null;
  try {
    const data = JSON.parse(dataLines.join("\n"));
    if (!data || typeof data !== "object") return null;
    return {
      event: event as AssistantStreamEvent,
      data: data as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}

/** Reads a Server-Sent Events body into its frames. */
export async function* readSseFrames(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<AssistantStreamFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      const parsed = parseSseFrame(frame);
      if (parsed) yield parsed;
    }
  }
}

/**
 * Coalesces the streamed text so a long answer does not re-render the
 * conversation once per token.
 */
export function createTextFlusher(apply: (text: string) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = "";

  return {
    push(text: string) {
      pending = text;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        apply(pending);
      }, 40);
    },
    flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      apply(pending);
    },
  };
}
