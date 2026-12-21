import { accessSync, constants, realpathSync } from 'node:fs';
import { join } from 'node:path';

const installDirectories = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'];

export function hostTool(name: 'az' | 'docker'): string {
  for (const directory of installDirectories) {
    try {
      const executable = realpathSync(join(directory, name));
      accessSync(executable, constants.X_OK);
      return executable;
    } catch { /* Try the next system installation directory. */ }
  }
  throw Error(`Missing ${name} in the supported installation directories: ${installDirectories.join(', ')}`);
}
