import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { workletSource } from "../web/lib/worklet";

type Worklet = new (options: { processorOptions: { channel: number } }) => {
  process(inputs: Float32Array[][]): boolean;
};

test("audio worklet emits channel, little-endian sequence, and PCM payload", () => {
  const frames: ArrayBuffer[] = [];
  let registered: Worklet | undefined;

  class FakeAudioWorkletProcessor {
    port = { postMessage: (frame: ArrayBuffer) => frames.push(frame) };
  }

  runInNewContext(workletSource, {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    sampleRate: 16_000,
    registerProcessor: (_name: string, processor: Worklet) => {
      registered = processor;
    },
  });

  assert.ok(registered);
  const Processor = registered;
  const processor = new Processor({ processorOptions: { channel: 1 } });
  const samples = new Float32Array(3_200).fill(0.25);
  processor.process([[samples]]);
  processor.process([[samples]]);

  assert.equal(frames.length, 2);
  for (const [seq, frame] of frames.entries()) {
    const view = new DataView(frame);
    assert.equal(view.byteLength, 6_405);
    assert.equal(view.getUint8(0), 1);
    assert.equal(view.getUint32(1, true), seq);
    assert.equal(view.getInt16(5, true), 8_191);
  }
});
