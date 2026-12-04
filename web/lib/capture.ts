import { workletSource } from './worklet';

export type Source = 'mic' | 'mic+tab';

export class NoTabAudioError extends Error {
  constructor() {
    super('No tab audio was shared');
    this.name = 'NoTabAudioError';
  }
}

export interface Capture {
  stop(): void;
}

export async function startCapture(
  source: Source,
  onFrame: (frame: ArrayBuffer) => void,
  onTabEnded: () => void,
): Promise<Capture> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
    throw new Error('This browser is not supported. Use desktop Chrome or Edge.');
  }

  const streams: MediaStream[] = [];
  let ctx: AudioContext | undefined;
  const cleanup = () => {
    streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    if (ctx && ctx.state !== 'closed') void ctx.close();
  };

  try {
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    streams.push(mic);

    let tab: MediaStream | null = null;
    if (source === 'mic+tab') {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      streams.push(display);
      display.getVideoTracks().forEach((t) => t.stop());
      const audioTracks = display.getAudioTracks();
      if (audioTracks.length === 0) throw new NoTabAudioError();
      audioTracks[0].addEventListener('ended', onTabEnded);
      tab = new MediaStream(audioTracks);
    }

    const c = new AudioContext();
    ctx = c;
    const url = URL.createObjectURL(new Blob([workletSource], { type: 'application/javascript' }));
    try {
      await c.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }

    const sink = c.createGain();
    sink.gain.value = 0;
    sink.connect(c.destination);

    const attach = (stream: MediaStream, channel: 0 | 1) => {
      const node = new AudioWorkletNode(c, 'pcm16-framer', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { channel },
      });
      node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => onFrame(e.data);
      c.createMediaStreamSource(stream).connect(node);
      node.connect(sink);
    };

    attach(mic, 0);
    if (tab) attach(tab, 1);
    await c.resume();

    return { stop: cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}