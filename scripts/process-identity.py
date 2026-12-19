import ctypes
import json
import os
import sys

pid = int(sys.argv[1])
try:
    pgid = os.getpgid(pid)
    if sys.platform == 'darwin':
        class BsdInfo(ctypes.Structure):
            _fields_ = [('words', ctypes.c_uint32 * 12), ('comm', ctypes.c_char * 16),
                        ('name', ctypes.c_char * 32), ('tail', ctypes.c_uint32 * 6),
                        ('sec', ctypes.c_uint64), ('usec', ctypes.c_uint64)]

        libproc = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
        info = BsdInfo()
        size = ctypes.sizeof(info)
        got = libproc.proc_pidinfo(pid, 3, ctypes.c_uint64(0), ctypes.byref(info), size)
        if got != size:
            # Recheck existence; a denied or partial read is not proof of death.
            os.getpgid(pid)
            raise RuntimeError('No complete process identity')
        if info.words[3] != pid or info.words[5] != os.geteuid() or info.tail[1] != pgid:
            raise RuntimeError('Process owner or group did not match')
        start = f'{info.sec}:{info.usec}'
    elif sys.platform == 'linux':
        path = f'/proc/{pid}/stat'
        with open(path, encoding='utf-8') as item:
            if os.fstat(item.fileno()).st_uid != os.geteuid():
                raise RuntimeError('Process owner did not match')
            fields = item.read().rsplit(')', 1)[1].split()
        if int(fields[2]) != pgid:
            raise RuntimeError('Process group did not match')
        start = fields[19]
    else:
        raise RuntimeError('Unsupported host')
except (ProcessLookupError, FileNotFoundError):
    sys.exit(3)
print(json.dumps({'pid': pid, 'pgid': pgid, 'start': start}))
