// Which program belongs to which module frame (BloodFlow.java, computers). The backend numbers programs, a
// frame gives each a key of its own. No page and no backend in here (tests/unit/programs.test.mjs).
export class Programs {
  /** `tell(entry, event, data)`: what a frame hears of its programs; `data.key` says which. */
  constructor(tell) {
    this.tell = tell;
    this.known = new Map(); // number -> { entry, key }
    this.early = new Map(); // number -> [[event, data]]: faster than the reply with the number
    this.gone = new Set(); // numbers whose frame is gone, until they end
  }

  /** A frame started this one; what was faster comes now. */
  started(run, entry, key) {
    this.known.set(run, { entry, key });
    const waiting = this.early.get(run) || [];
    this.early.delete(run);
    for (const [event, data] of waiting) this.hear(run, event, data);
  }

  /** Something from the backend: 'java.output' or 'java.ended'. */
  hear(run, event, data) {
    const p = this.known.get(run);
    if (event === 'java.ended') {
      this.known.delete(run);
      if (this.gone.delete(run)) return;
    }
    if (p) this.tell(p.entry, event, { ...data, key: p.key });
    else if (!this.gone.has(run)) this.early.set(run, [...(this.early.get(run) || []), [event, data]]);
  }

  /** The number of a frame's program, null when it is not running. */
  of(entry, key) {
    for (const [run, p] of this.known) if (p.entry === entry && p.key === key) return run;
    return null;
  }

  /** The numbers of a frame's programs. */
  all(entry) {
    return [...this.known].filter(([, p]) => p.entry === entry).map(([run]) => run);
  }

  count(entry) {
    return this.all(entry).length;
  }

  /** The frame is gone or starts anew: the numbers of its programs, for the backend to stop. */
  take(entry) {
    const runs = this.all(entry);
    runs.forEach((run) => this.forget(run));
    return runs;
  }

  /** Nobody wants to hear of this one any more. */
  forget(run) {
    this.known.delete(run);
    this.early.delete(run);
    this.gone.add(run);
  }

  /** How many are remembered for later (for tests). */
  kept() {
    return this.early.size + this.gone.size;
  }
}
