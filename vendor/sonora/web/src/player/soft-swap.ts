/** Danach ist die Überblendung unhörbar abgeschlossen (≈ 6 Zeitkonstanten). */
const SETTLE_FACTOR = 6;

/**
 * Tauscht den Inhalt eines Audioknotens ohne Knacken. Kennlinien und Hallräume
 * lassen sich nicht stufenlos ändern, deshalb gibt es jeden Knoten doppelt: Der
 * stille bekommt den neuen Inhalt, dann wird übergeblendet. Beim Ziehen an
 * einem Regler zählt immer nur der letzte Wert, Zwischenwerte fallen weg.
 */
export class SoftSwap<T extends AudioNode> {
  private readonly gains: readonly [GainNode, GainNode];
  private live: 0 | 1 = 0;
  private pending: ((node: T) => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly nodes: readonly [T, T],
    input: AudioNode,
    output: AudioNode,
    private readonly timeConstantSec: number,
    /** Entlastet den abgelösten Knoten, sobald er nicht mehr zu hören ist. */
    private readonly release?: (node: T) => void,
  ) {
    const first = ctx.createGain();
    const second = ctx.createGain();
    first.gain.value = 1;
    second.gain.value = 0;
    this.gains = [first, second];
    for (const [index, node] of nodes.entries()) {
      input.connect(node);
      const gain = index === 0 ? first : second;
      node.connect(gain);
      gain.connect(output);
    }
  }

  public swap(fill: (node: T) => void): void {
    this.pending = fill;
    if (this.timer === null) this.run();
  }

  private run(): void {
    const fill = this.pending;
    if (!fill) return;
    this.pending = null;
    const previous = this.live;
    const next = previous === 0 ? 1 : 0;
    fill(this.nodes[next]);
    const now = this.ctx.currentTime;
    this.gains[next].gain.setTargetAtTime(1, now, this.timeConstantSec);
    this.gains[previous].gain.setTargetAtTime(0, now, this.timeConstantSec);
    this.live = next;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        if (this.pending) this.run();
        else this.release?.(this.nodes[previous]);
      },
      this.timeConstantSec * SETTLE_FACTOR * 1000,
    );
  }
}
