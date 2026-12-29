import type { Board } from "../circuit/board.ts";

let audio: AudioContext | undefined;
/** The browser lets a page make sound only after a press of a key or pointer. */
const maySound = () => navigator.userActivation?.hasBeenActive && typeof AudioContext !== "undefined";

/** A short mechanical click. `pitch` is in Hz: a button is higher than a plug. */
export function click(pitch: number, volume = 0.12): void {
  if (!maySound()) return;
  audio ??= new AudioContext();
  const length = Math.round(audio.sampleRate * 0.03);
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const t = i / audio.sampleRate;
    samples[i] = Math.exp(-t * 260) * (Math.sin(2 * Math.PI * pitch * t) + 0.7 * (Math.random() * 2 - 1));
  }
  const source = audio.createBufferSource();
  const gain = audio.createGain();
  gain.gain.value = volume;
  source.buffer = buffer;
  source.connect(gain).connect(audio.destination);
  source.start();
}

const buzzers = new Map<string, { tone: OscillatorNode; gain: GainNode }>();

/** Let every buzzer on the board sound at its frequency in hertz, and silence all others. */
export function buzz(hertz: Record<string, number>, board: Board | null): void {
  const wanted = new Map((board?.parts ?? []).filter((part) => part.kind === "piezo" && hertz[part.id] > 0).map((part) => [part.id, hertz[part.id]]));
  for (const [id, { tone, gain }] of buzzers) {
    if (wanted.has(id)) continue;
    gain.gain.setTargetAtTime(0, audio!.currentTime, 0.004);
    tone.stop(audio!.currentTime + 0.05);
    buzzers.delete(id);
  }
  if (wanted.size === 0 || !maySound()) return;
  audio ??= new AudioContext();
  for (const [id, pitch] of wanted) {
    let buzzer = buzzers.get(id);
    if (!buzzer) {
      buzzer = { tone: audio.createOscillator(), gain: audio.createGain() };
      // A thin disc driven by a pin that switches hard: a square wave without its lowest and highest parts.
      const disc = audio.createBiquadFilter();
      Object.assign(disc, { type: "bandpass" });
      disc.frequency.value = 3200;
      disc.Q.value = 0.4;
      buzzer.tone.type = "square";
      buzzer.gain.gain.value = 0;
      buzzer.tone.connect(disc).connect(buzzer.gain).connect(audio.destination);
      buzzer.gain.gain.setTargetAtTime(0.06, audio.currentTime, 0.004);
      buzzer.tone.start();
      buzzers.set(id, buzzer);
    }
    buzzer.tone.frequency.setValueAtTime(pitch, audio.currentTime);
  }
}
