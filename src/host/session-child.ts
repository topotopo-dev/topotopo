import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

/** On POSIX, create a process group for the child and subprocesses such as Blender. */
export const sessionChildDetached = process.platform !== 'win32';

/** End a session child and any subprocesses it started. */
export function killSessionChild(child: ChildProcess) {
  const { pid, exitCode, signalCode } = child;
  if (!pid || exitCode !== null || signalCode !== null) return;
  if (sessionChildDetached) {
    try { process.kill(-pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    return;
  }
  const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  killer.once('error', () => { child.kill('SIGKILL'); });
  killer.once('exit', (code) => { if (code !== 0) child.kill('SIGKILL'); });
}
