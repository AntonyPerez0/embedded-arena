let audio: AudioContext | undefined;

/** A short mechanical click. `pitch` is in Hz: a button is higher than a plug. Browsers allow it only after a press of a key or pointer. */
export function click(pitch: number, volume = 0.12): void {
  if (!navigator.userActivation?.hasBeenActive || typeof AudioContext === "undefined") return;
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
