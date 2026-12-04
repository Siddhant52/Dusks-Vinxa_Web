import { workletSource } from './worklet';

export type Source = 'mic' | 'mic+tab';

export class NoTabAudioError extends Error {
  constructor() {
    super('No tab audio was shared');
    this.name = 'NoTabAudioError';
  }
}

/** An error whose message is already written for the end user. */
export class CaptureError extends Error {}

export interface Capture {
  stop(): void;
}

function micError(e: unknown): CaptureError {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return new CaptureError('Microphone access was blocked. Allow the microphone in the address bar and press Start again.');
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return new CaptureError('No microphone was found. Plug one in or check your system sound settings.');
  if (name === 'NotReadableError' || name === 'AbortError')
    return new CaptureError('The microphone is busy or unavailable (another app may be using it).');
  return new CaptureError(e instanceof Error ? e.message : 'Could not open the microphone.');
}

export async function startCapture(
  source: Source,
  onFrame: (frame: ArrayBuffer) => void,
  onTabEnded: () => void,
  onMicEnded: () => void,
): Promise<Capture> {
  if (!window.isSecureContext) {
    throw new CaptureError('Microphone capture needs HTTPS (or http://localhost).');
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
    throw new CaptureError('This browser is not supported. Use desktop Chrome or Edge.');
  }

  const streams: MediaStream[] = [];
  let ctx: AudioContext | undefined;
  const cleanup = () => {
    streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    if (ctx && ctx.state !== 'closed') void ctx.close();
  };

  try {
    // The share picker needs a fresh click, and the mic permission prompt can take a while,
    // so the picker is opened first.
    let tab: MediaStream | null = null;
    if (source === 'mic+tab') {
      let display: MediaStream;
      try {
        display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      } catch {
        throw new CaptureError('Tab sharing was cancelled. Choose a Chrome tab and tick "Share tab audio".');
      }
      streams.push(display);
      display.getVideoTracks().forEach((t) => t.stop());
      const audioTracks = display.getAudioTracks();
      if (audioTracks.length === 0) throw new NoTabAudioError();
      audioTracks[0].addEventListener('ended', onTabEnded);
      tab = new MediaStream(audioTracks);
    }

    let mic: MediaStream;
    try {
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      throw micError(e);
    }
    streams.push(mic);
    mic.getAudioTracks()[0]?.addEventListener('ended', onMicEnded);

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

    const attach = (stream: MediaStream) => {
      const node = new AudioWorkletNode(c, 'pcm16-framer', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { channel: stream === mic ? 0 : 1 },
      });
      node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => onFrame(e.data);
      c.createMediaStreamSource(stream).connect(node);
      node.connect(sink);
    };

    attach(mic);
    if (tab) attach(tab);
    await c.resume();

    return { stop: cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}
