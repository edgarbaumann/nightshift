import type { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';

type Child = EventEmitter & { stdout: Readable; kill(signal: NodeJS.Signals): boolean };

export function readDrillChild(proc: Child, drill?: 'fix' | 'test'): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = '';
    let killed = false;
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(output);
    };
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      proc.stdout.destroy();
      finish(Error(`Child timed out before ${drill ? `the ${drill} interruption` : 'stdout closed'}\n${output}`));
    }, 30_000);
    proc.stdout.on('data', data => {
      output += String(data);
      if (drill && !killed && output.includes(`m2: ${drill} in flight\n`)) killed = proc.kill('SIGKILL');
    });
    proc.once('error', finish);
    const exited = (code: number | null, signal: NodeJS.Signals | null) => {
      if (drill) proc.stdout.destroy();
      const success = drill ? killed && signal === 'SIGKILL' : code === 0;
      finish(success ? undefined : Error(`Child failed: code=${code} signal=${signal}\n${output}`));
    };
    // Only the deliberately killed child may leave orphaned processes holding pipes.
    proc.once(drill ? 'exit' : 'close', exited);
  });
}
