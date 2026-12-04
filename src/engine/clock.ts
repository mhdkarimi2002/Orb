export type Context = { actionId: number; requestId?: number; connectionId?: number; parentConnectionId?: number };
export type EventFields = {
  protocol: string;
  summary: string;
  explanation: string;
  kind?: 'internal' | 'wire_tx' | 'wire_rx' | 'drop' | 'timer';
  deviceId?: string;
  interfaceId?: string;
  relatedInterfaceIds?: string[];
  linkId?: string;
  frameId?: number;
  details?: Record<string, unknown>;
};

export type TraceEvent = EventFields & Context & { id: number; timeMs: number; parentEventId?: number };

type Task = { at: number; order: number; run: () => void };

export class Clock {
  time = 0;
  readonly trace: TraceEvent[] = [];
  private queue: Task[] = [];
  private sequence = 0;

  schedule(delay: number, run: () => void) {
    const task = { at: this.time + delay, order: ++this.sequence, run };
    this.queue.push(task);
    this.queue.sort((a, b) => a.at - b.at || a.order - b.order);
    return () => {
      const index = this.queue.indexOf(task);
      if (index >= 0) this.queue.splice(index, 1);
    };
  }

  advance() {
    const task = this.queue.shift();
    if (!task) return false;
    this.time = task.at;
    task.run();
    return true;
  }

  stop() {
    this.queue = [];
  }

  emit(context: Context, fields: EventFields, parentEventId?: number) {
    const id = this.trace.length + 1;
    this.trace.push({ kind: 'internal', ...fields, ...context, id, timeMs: this.time, parentEventId });
    return id;
  }
}
