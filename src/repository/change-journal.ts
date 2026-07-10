import { readFile, writeFile } from "node:fs/promises";

export interface FileSnapshot {
  path: string;
  originalContent: string | null; // null = file did not exist
}

export class ChangeJournal {
  private snapshots = new Map<string, FileSnapshot>();

  async record(absolutePath: string): Promise<void> {
    if (this.snapshots.has(absolutePath)) return;
    try {
      const content = await readFile(absolutePath, "utf-8");
      this.snapshots.set(absolutePath, { path: absolutePath, originalContent: content });
    } catch {
      // File doesn't exist — new file
      this.snapshots.set(absolutePath, { path: absolutePath, originalContent: null });
    }
  }

  async rollback(): Promise<void> {
    for (const snap of this.snapshots.values()) {
      if (snap.originalContent === null) {
        // New file — remove it
        const { unlink } = await import("node:fs/promises");
        try { await unlink(snap.path); } catch { /* already gone */ }
      } else {
        await writeFile(snap.path, snap.originalContent, "utf-8");
      }
    }
    this.snapshots.clear();
  }

  getChangedPaths(): string[] {
    return Array.from(this.snapshots.keys());
  }
}
