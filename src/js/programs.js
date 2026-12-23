// Which program belongs to which module frame (BloodFlow.java, computers). The backend numbers programs, a
// frame gives each a key of its own; and whether a module may run any. No page and no backend in here
// (tests/unit/programs.test.mjs).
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

/** After a "Don't allow" a module cannot ask again at once: time to leave it. */
const PAUSE = 3000;

/** Whether the user lets a module run programs: asked once, never for a module that is closed. */
export class Consent {
  /**
   * `allowed(id)` and `allow(id)`: the backend's memory. `ask(module, signal)`: the question, resolves
   * true or false (false when `signal` says that the module was closed).
   */
  constructor({ allowed, allow, ask, now = Date.now }) {
    Object.assign(this, { allowed, allow, ask, now });
    this.open = new Map(); // id -> the question that is open
    this.refused = new Map(); // id -> when
  }

  /** Resolves once the module may, else rejects with the reason. */
  async get(module, signal) {
    const { id, name } = module;
    const closed = () => { if (signal.aborted) throw new Error(`${name} was closed`); };
    const yes = await this.allowed(id);
    closed();
    if (yes) return;
    if (!this.open.has(id)) {
      if (this.now() - (this.refused.get(id) ?? -PAUSE) < PAUSE) this.no(name);
      this.open.set(id, this.ask(module, signal).finally(() => this.open.delete(id)));
    }
    const ok = await this.open.get(id);
    closed();
    if (!ok) { this.refused.set(id, this.now()); this.no(name); }
    await this.allow(id);
  }

  no(name) {
    throw new Error(`${name} may not run programs: you have not allowed it`);
  }
}
