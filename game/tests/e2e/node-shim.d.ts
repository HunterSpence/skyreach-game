/* Minimal Node typings: the repo has no @types/node and may add no dependency. Delete this file if @types/node is ever added
 * (its `process` declaration would clash with this one). Covers only what tests/e2e, playwright.config.ts and
 * scripts/planted-fault.ts call. */
declare const process: {
  env: Record<string, string | undefined>;
  argv: string[];
  execPath: string;
  platform: string;
  exitCode?: number;
  cwd(): string;
  on(event: string, fn: () => void): void;
  exit(code?: number): never;
};
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array & { toString(enc?: string): string };
  export function readFileSync(path: string, enc: 'utf8'): string;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function readdirSync(path: string, opts?: { withFileTypes?: false }): string[];
  export function readdirSync(path: string, opts: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, opts?: { recursive?: boolean }): void;
}
declare module 'node:path' {
  export function join(...p: string[]): string;
  export function resolve(...p: string[]): string;
  export function dirname(p: string): string;
  export function relative(from: string, to: string): string;
  export const sep: string;
}
declare module 'node:child_process' {
  export function spawnSync(
    cmd: string,
    args: string[],
    opts?: { cwd?: string; env?: Record<string, string | undefined>; stdio?: 'inherit' | 'pipe'; encoding?: 'utf8' },
  ): { status: number | null; stdout: string; stderr: string; error?: Error };
}
