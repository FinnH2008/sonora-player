/* global AudioWorkletProcessor, registerProcessor */
/** Lo-Fi: gröbere Auflösung und niedrigere Abtastrate. */
class SonoraBitcrusherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'bitDepth',
        defaultValue: 16,
        minValue: 6,
        maxValue: 16,
        automationRate: 'k-rate',
      },
      {
        name: 'downsampleFactor',
        defaultValue: 1,
        minValue: 1,
        maxValue: 16,
        automationRate: 'k-rate',
      },
      {
        name: 'mix',
        defaultValue: 0,
        minValue: 0,
        maxValue: 1,
        automationRate: 'k-rate',
      },
    ];
  }
  constructor() {
    super();
    this._phase = 0;
    this._heldSamples = [0, 0];
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !output || input.length === 0) return true;
    const bitDepth = Math.max(6, Math.min(16, parameters.bitDepth[0] ?? 16));
    const factor = Math.max(1, Math.round(parameters.downsampleFactor[0] ?? 1));
    const mix = Math.max(0, Math.min(1, parameters.mix[0] ?? 0));
    const step = Math.pow(0.5, bitDepth);
    const frameCount = output[0].length;
    for (let i = 0; i < frameCount; i++) {
      this._phase++;
      const shouldSample = this._phase >= factor;
      if (shouldSample) {
        this._phase = 0;
      }
      for (let ch = 0; ch < output.length; ch++) {
        const inChan = input[Math.min(ch, input.length - 1)];
        const dry = inChan ? inChan[i] : 0;
        if (shouldSample) {
          this._heldSamples[ch] = step * Math.floor(dry / step + 0.5);
        }
        const wet = this._heldSamples[ch] ?? dry;
        output[ch][i] = dry * (1 - mix) + wet * mix;
      }
    }
    return true;
  }
}
registerProcessor('sonora-bitcrusher-processor', SonoraBitcrusherProcessor);
