export class RingBuffer<T> {
  private items: T[] = [];

  constructor(private cap: number) {}

  push(x: T): void {
    this.items.push(x);
    if (this.items.length > this.cap) this.items.shift();
  }

  snapshot(): T[] {
    return this.items.slice();
  }

  clear(): void {
    this.items = [];
  }
}