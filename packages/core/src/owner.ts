/**
 * Tracks what each module registered so stop and hot reload can remove all of it.
 * The core itself registers under the owner 'core'.
 */
export class Ownership {
  private readonly disposers = new Map<string, (() => void)[]>();

  add(owner: string, dispose: () => void): () => void {
    const list = this.disposers.get(owner) ?? [];
    list.push(dispose);
    this.disposers.set(owner, list);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      dispose();
      const current = this.disposers.get(owner);
      if (current)
        this.disposers.set(
          owner,
          current.filter((d) => d !== dispose),
        );
    };
  }

  release(owner: string): void {
    const list = this.disposers.get(owner) ?? [];
    this.disposers.delete(owner);
    for (const d of list.reverse()) d();
  }
}
