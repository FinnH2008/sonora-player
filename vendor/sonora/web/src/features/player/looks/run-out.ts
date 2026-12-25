/** Drei Umdrehungen Auslaufrille, dann hebt der Arm ab. */
export const RUN_OUT_TURNS = 3;
export const RUN_OUT_MS = RUN_OUT_TURNS * 1800;

/** Leises Knistern mit einem weichen Knacks pro Umdrehung. */
export function crackleSamples(
  sampleRate: number,
  random: () => number = Math.random,
): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(
    Math.floor((sampleRate * RUN_OUT_MS) / 1000),
  );
  let hiss = 0;
  let pop = 0;
  const turn = (sampleRate * RUN_OUT_MS) / 1000 / RUN_OUT_TURNS;
  for (let index = 0; index < samples.length; index += 1) {
    hiss += (random() * 2 - 1 - hiss) * 0.12;
    if (random() < 9 / sampleRate) pop = (random() * 2 - 1) * 0.5;
    pop *= 0.985;
    const sinceTurn = (index % turn) / sampleRate;
    const thump =
      Math.sin(2 * Math.PI * 62 * sinceTurn) * Math.exp(-sinceTurn * 26) * 0.55;
    const fade = Math.min(1, (samples.length - index) / (sampleRate * 0.4));
    samples[index] = (hiss * 0.16 + pop + thump) * fade;
  }
  return samples;
}

/** Spielt das Knistern leise ab; die Rückgabe bricht es ab. */
export function playRunOut(volume: number): () => void {
  if (volume <= 0 || typeof AudioContext === 'undefined') {
    return () => undefined;
  }
  const context = new AudioContext();
  const buffer = context.createBuffer(
    1,
    Math.floor((context.sampleRate * RUN_OUT_MS) / 1000),
    context.sampleRate,
  );
  buffer.copyToChannel(crackleSamples(context.sampleRate), 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  const gain = context.createGain();
  gain.gain.value = Math.min(1, volume) * 0.16;
  source.connect(gain).connect(context.destination);
  let isClosed = false;
  const stop = () => {
    if (isClosed) return;
    isClosed = true;
    void context.close();
  };
  source.onended = stop;
  source.start();
  return stop;
}
