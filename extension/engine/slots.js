// Turnos con prioridad: entre lo que espera pasa lo de menor número (lo que el
// usuario está mirando = 0) y, a igual prioridad, lo más antiguo. La página
// actualiza las prioridades al hacer scroll.

export class Priorities {
  constructor() {
    this.map = new Map();
    this.slots = new Set();
  }
  get(id) {
    return this.map.get(id) ?? Infinity;
  }
  set(id, p) {
    this.map.set(id, p);
    for (const s of this.slots) s.pump();
  }
  forget(id) {
    this.map.delete(id);
  }
}

export class Slots {
  constructor(n, prio) {
    this.free = n;
    this.prio = prio;
    this.waiting = [];
    this.running = [];
    prio.slots.add(this);
  }

  run(id, fn) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ id, fn, resolve, reject });
      this.pump();
    });
  }

  /** Mientras corre algo que está en pantalla, lo que se adelanta espera su turno. */
  mayStart(id) {
    return this.prio.get(id) <= 0 || !this.running.some((r) => this.prio.get(r) <= 0);
  }

  pump() {
    while (this.free > 0 && this.waiting.length) {
      let best = 0;
      for (let i = 1; i < this.waiting.length; i++) {
        if (this.prio.get(this.waiting[i].id) < this.prio.get(this.waiting[best].id)) best = i;
      }
      if (!this.mayStart(this.waiting[best].id)) return;
      const [job] = this.waiting.splice(best, 1);
      this.free--;
      this.running.push(job.id);
      Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => {
        this.free++;
        this.running.splice(this.running.indexOf(job.id), 1);
        this.pump();
      });
    }
  }
}
