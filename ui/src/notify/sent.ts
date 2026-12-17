/** The notification keys already sent for one group, on this device, with the time each was sent. */
export class SentLog {
  private key: string;

  constructor(
    private storage: Storage,
    groupId: string,
  ) {
    this.key = `tempo.sent.${groupId}`;
  }

  private read(): Record<string, number> | undefined {
    const raw = this.storage.getItem(this.key);
    if (raw === null) return undefined;
    try {
      const data = JSON.parse(raw);
      return data && typeof data === 'object' ? data : {};
    } catch {
      return {};
    }
  }

  private write(data: Record<string, number>): void {
    this.storage.setItem(this.key, JSON.stringify(data));
  }

  /** True when nothing was ever stored for this group on this device. */
  isNew(): boolean {
    return this.read() === undefined;
  }

  has(key: string): boolean {
    return key in (this.read() ?? {});
  }

  add(key: string, at: number): void {
    this.write({ ...(this.read() ?? {}), [key]: at });
  }

  /** Drops the keys sent before `before` (ms). */
  prune(before: number): void {
    const data = this.read();
    if (!data) return;
    this.write(Object.fromEntries(Object.entries(data).filter(([, at]) => at >= before)));
  }
}
