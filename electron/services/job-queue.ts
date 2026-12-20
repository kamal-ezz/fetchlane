import type { Job } from "../shared/job.types";
import type { JobStore } from "./job-store";
import type { ManagerEvents } from "./manager-events";

// The order waiting jobs start in. Each waiting job's queuePosition is
// saved with it, so the order survives a restart; positions only need to
// increase along the queue, not to be consecutive.
export class JobQueue {
  private ids: string[] = [];
  // When each started job was taken, and for jobs put back without
  // starting, when they had been taken: put-back jobs keep that order.
  private takes = 0;
  private readonly taken = new Map<string, number>();
  private readonly heldBack = new Map<string, number>();

  constructor(
    private readonly store: JobStore,
    private readonly updates: ManagerEvents,
  ) {}

  get length(): number {
    return this.ids.length;
  }

  list(): string[] {
    return [...this.ids];
  }

  // Assign positions on detached jobs. Only expose them after commit succeeds.
  append(jobs: readonly Job[], commit: () => void): void {
    let next = this.nextPosition();
    for (const job of jobs) job.queuePosition = next++;
    commit();
    for (const job of jobs) this.ids.push(job.id);
  }

  // The next job to start. Its cleared position is saved with its next
  // state change.
  take(): string | undefined {
    const id = this.ids[0];
    // A user may pause and resume while the previous run is locating tools.
    if (id === undefined || this.taken.has(id)) return undefined;
    this.ids.shift();
    this.heldBack.delete(id);
    this.taken.set(id, this.takes++);
    const job = this.store.get(id);
    if (job) job.queuePosition = null;
    return id;
  }

  // Returns a taken job that could not start to the front of the queue,
  // behind any taken before it that were also put back, and saves every
  // position.
  putBack(id: string): void {
    const order = this.taken.get(id) ?? this.takes;
    this.taken.delete(id);
    let at = 0;
    while (at < this.ids.length && this.heldBackBefore(this.ids[at]!, order))
      at++;
    this.ids.splice(at, 0, id);
    this.heldBack.set(id, order);
    this.sync(true);
  }

  // A taken job's run has ended.
  finished(id: string): void {
    this.taken.delete(id);
  }

  private heldBackBefore(id: string, order: number): boolean {
    const heldAt = this.heldBack.get(id);
    return heldAt !== undefined && heldAt < order;
  }

  // The caller's state change saves and reports the cleared position.
  remove(job: Job): void {
    this.heldBack.delete(job.id);
    const index = this.ids.indexOf(job.id);
    if (index >= 0) this.ids.splice(index, 1);
    job.queuePosition = null;
  }

  // Replaces the whole order, as after a restart, and saves every position.
  restore(ids: readonly string[]): void {
    this.ids = [...ids];
    this.sync(true);
  }

  // Puts jobs ahead of everything waiting, and saves every position.
  prepend(ids: readonly string[]): void {
    this.ids = [...ids, ...this.ids];
    this.sync(true);
  }

  // Moves the requested jobs into the order given, using only the slots
  // they already hold, so jobs that were not mentioned stay where they are.
  reorder(ids: readonly string[]): string[] {
    const requestedSet = new Set(ids);
    if (requestedSet.size !== ids.length)
      throw new Error("Queue order cannot repeat the same job");
    if (ids.some((id) => !this.store.has(id)))
      throw new Error("Queue order contains an unknown job");

    const queuedSet = new Set(this.ids);
    const requested = ids.filter((id) => queuedSet.has(id));
    const slots = this.ids.flatMap((id, index) =>
      requestedSet.has(id) ? [index] : [],
    );
    const reordered = [...this.ids];
    slots.forEach((slot, index) => {
      reordered[slot] = requested[index]!;
    });

    this.store.saveQueueOrder(reordered);
    this.ids = reordered;
    this.sync(false);
    return this.list();
  }

  private nextPosition(): number {
    const lastId = this.ids[this.ids.length - 1];
    const last = lastId === undefined ? null : this.store.get(lastId);
    return last?.queuePosition == null ? 0 : last.queuePosition + 1;
  }

  // Renumbers the queue from 0, clears positions left on jobs outside it,
  // and reports the changes.
  private sync(persist: boolean): void {
    const queued = new Set(this.ids);
    const changed: Job[] = [];
    this.ids.forEach((id, index) => {
      const job = this.store.get(id);
      if (!job || job.queuePosition === index) return;
      job.queuePosition = index;
      changed.push(job);
    });
    for (const job of this.store.list()) {
      if (job.queuePosition === null || queued.has(job.id)) continue;
      job.queuePosition = null;
      changed.push(job);
    }

    if (!changed.length) return;
    if (persist) this.store.saveMany(changed);
    this.updates.emitPositions(
      changed.map((job): [string, number | null] => [
        job.id,
        job.queuePosition,
      ]),
    );
  }
}
