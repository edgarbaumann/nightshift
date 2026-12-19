import { execFileSync } from 'node:child_process';
import { closeSync, fsyncSync, openSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [attempt, pid] = process.argv.slice(2);
const text = execFileSync('/usr/bin/python3', [fileURLToPath(new URL('./process-identity.py', import.meta.url)), pid], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' } });
const record = JSON.parse(text);
if (record.pid !== Number(pid) || record.pgid !== record.pid) throw Error('Not the expected process group leader');
const temp = join(attempt, 'pid.tmp');
const fd = openSync(temp, 'wx', 0o600);
try { writeFileSync(fd, JSON.stringify(record)); fsyncSync(fd); }
finally { closeSync(fd); }
renameSync(temp, join(attempt, 'pid.json'));
const dir = openSync(attempt, 'r');
try { fsyncSync(dir); } finally { closeSync(dir); }
