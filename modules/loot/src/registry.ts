/** Hooks other modules register by name, asked in the order they came (design 2.9.5). */
export class Registry<T> {
  private readonly entries = new Map<string, T>();

  /** Adds a hook; the function returned takes it away again (at its module's stop). */
  register(name: string, hook: T): () => void {
    if (this.entries.has(name)) throw new Error(`${name} is already registered`);
    this.entries.set(name, hook);
    return () => {
      if (this.entries.get(name) === hook) this.entries.delete(name);
    };
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  values(): T[] {
    return [...this.entries.values()];
  }
}
