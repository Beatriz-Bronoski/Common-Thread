// A bounded bridge from live source messages to an async audio consumer.
export class AudioQueue {
  constructor({ maxBytes = 1_000_000 } = {}) {
    this.maxBytes = maxBytes;
    this.items = [];
    this.queuedBytes = 0;
    this.waiter = null;
    this.closed = false;
    this.error = null;
  }

  push({ pcm, t_ms }) {
    if (this.closed) throw new Error("Audio source is closed");
    if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2) {
      throw new Error("Audio chunks must contain nonempty PCM16 samples");
    }
    if (!Number.isSafeInteger(t_ms) || t_ms < 0) throw new Error("Invalid audio timestamp");
    const item = { pcm, t_ms };
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter.resolve({ value: item, done: false });
      return;
    }
    if (this.queuedBytes + pcm.length > this.maxBytes) {
      throw new Error("Audio consumer is too far behind the source");
    }
    this.items.push(item);
    this.queuedBytes += pcm.length;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter.resolve({ done: true });
    }
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    this.error = error;
    this.items = [];
    this.queuedBytes = 0;
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter.reject(error);
    }
  }

  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) {
          const value = this.items.shift();
          this.queuedBytes -= value.pcm.length;
          return Promise.resolve({ value, done: false });
        }
        if (this.error) return Promise.reject(this.error);
        if (this.closed) return Promise.resolve({ done: true });
        return new Promise((resolve, reject) => { this.waiter = { resolve, reject }; });
      },
    };
  }
}
