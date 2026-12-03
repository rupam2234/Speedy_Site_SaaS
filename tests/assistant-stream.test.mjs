import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createTextFlusher,
  formatSseFrame,
  readSseFrames,
} from "../src/lib/rum/assistantStream.ts";

/** Builds a body that delivers the given chunks in order. */
function makeBody(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

/** Reads every frame out of a body. */
async function readAll(body) {
  const frames = [];
  for await (const frame of readSseFrames(body)) frames.push(frame);
  return frames;
}

describe("assistant stream frames", () => {
  it("formats a frame with an event name and a JSON payload", () => {
    assert.equal(
      formatSseFrame("delta", { text: "hello" }),
      'event: delta\ndata: {"text":"hello"}\n\n',
    );
  });

  it("reads the frames out of a streamed body", async () => {
    const frames = await readAll(
      makeBody([
        'event: delta\ndata: {"text":"Start with "}\n\n',
        'event: delta\ndata: {"text":"/pricing."}\n\n',
        'event: meta\ndata: {"citations":["issue:1"],"limitations":[]}\n\n',
        'event: done\ndata: {"cached":false}\n\n',
      ]),
    );

    assert.equal(frames.length, 4);
    assert.equal(frames[0].event, "delta");
    assert.equal(frames[0].data.text, "Start with ");
    assert.equal(frames[1].data.text, "/pricing.");
    assert.equal(frames[2].event, "meta");
    assert.deepEqual(frames[2].data.citations, ["issue:1"]);
    assert.equal(frames[3].event, "done");
    assert.equal(frames[3].data.cached, false);
  });

  it("reassembles a frame that arrives in two chunks", async () => {
    const frames = await readAll(
      makeBody([
        'event: delta\ndata: {"text":"Start',
        ' with /pricing."}\n\n',
      ]),
    );

    assert.equal(frames.length, 1);
    assert.equal(frames[0].data.text, "Start with /pricing.");
  });

  it("ignores a frame that carries no data", async () => {
    const frames = await readAll(
      makeBody([": keep alive\n\n", 'event: done\ndata: {}\n\n']),
    );

    assert.equal(frames.length, 1);
    assert.equal(frames[0].event, "done");
  });

  it("ignores a data payload that is not JSON", async () => {
    const frames = await readAll(makeBody(["event: delta\ndata: not json\n\n"]));
    assert.equal(frames.length, 0);
  });
});

describe("assistant text flusher", () => {
  it("coalesces the updates and always applies the final text", () => {
    const applied = [];
    const flusher = createTextFlusher((text) => applied.push(text));

    flusher.push("S");
    flusher.push("St");
    flusher.push("Star");
    assert.deepEqual(applied, [], "no update is applied before the flush");

    flusher.flush();
    assert.deepEqual(applied, ["Star"]);
  });
});
