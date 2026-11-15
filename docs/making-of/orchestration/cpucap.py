"""Hard-cap CPU for a command (or for running processes) with a Windows job object, so builds never pin the PC.
  python cpucap.py <percent> -- <command ...>     run the command; it and every child share <percent> of total CPU
  python cpucap.py <percent> --pids 12 34 ...    cap processes that are already running (and children they spawn later)
Job objects nest on Windows 8+, so this works inside other jobs. Children die with the job (KILL_ON_JOB_CLOSE) in run mode."""
import ctypes, ctypes.wintypes as wt, subprocess, sys

k = ctypes.WinDLL("kernel32", use_last_error=True)
k.CreateJobObjectW.restype = wt.HANDLE
k.OpenProcess.restype = wt.HANDLE
k.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
k.SetInformationJobObject.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_void_p, wt.DWORD]
k.AssignProcessToJobObject.argtypes = [wt.HANDLE, wt.HANDLE]
k.GetCurrentProcess.restype = wt.HANDLE


class _Rate(ctypes.Structure):  # JOBOBJECT_CPU_RATE_CONTROL_INFORMATION
    _fields_ = [("ControlFlags", wt.DWORD), ("CpuRate", wt.DWORD)]


class _Basic(ctypes.Structure):  # JOBOBJECT_BASIC_LIMIT_INFORMATION
    _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("LimitFlags", wt.DWORD), ("c", ctypes.c_size_t),
                ("d", ctypes.c_size_t), ("e", wt.DWORD), ("f", ctypes.c_size_t), ("g", wt.DWORD), ("h", wt.DWORD)]


class _Ext(ctypes.Structure):  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    _fields_ = [("Basic", _Basic), ("Io", ctypes.c_ulonglong * 6), ("p", ctypes.c_size_t), ("j", ctypes.c_size_t),
                ("pp", ctypes.c_size_t), ("pj", ctypes.c_size_t)]


def capped_job(percent, kill_on_close):
    job = k.CreateJobObjectW(None, None)
    rate = _Rate(0x1 | 0x4, max(100, min(10000, int(percent * 100))))  # ENABLE | HARD_CAP; CpuRate = % x 100 of all CPUs
    ok = job and k.SetInformationJobObject(job, 15, ctypes.byref(rate), ctypes.sizeof(rate))
    if ok and kill_on_close:
        ext = _Ext(); ext.Basic.LimitFlags = 0x2000  # KILL_ON_JOB_CLOSE
        ok = k.SetInformationJobObject(job, 9, ctypes.byref(ext), ctypes.sizeof(ext))
    if not ok:
        raise OSError("cpucap: job setup failed, winerror %d" % ctypes.get_last_error())
    return job


if __name__ == "__main__":
    pct = float(sys.argv[1])
    if sys.argv[2] == "--pids":
        job = capped_job(pct, kill_on_close=False)
        n = 0
        for pid in map(int, sys.argv[3:]):
            h = k.OpenProcess(0x0100 | 0x0001 | 0x1000, False, pid)  # SET_QUOTA | TERMINATE | QUERY_LIMITED_INFORMATION
            n += bool(h and k.AssignProcessToJobObject(job, h))
        print(f"cpucap: {n}/{len(sys.argv) - 3} processes capped at {pct:g}% total")
        sys.exit(0)  # the job outlives this handle while its processes run (each process references its job)
    assert sys.argv[2] == "--", "usage: cpucap.py <percent> -- <command ...>"
    job = capped_job(pct, kill_on_close=True)
    if not k.AssignProcessToJobObject(job, k.GetCurrentProcess()):
        raise OSError("cpucap: assign failed, winerror %d" % ctypes.get_last_error())
    sys.exit(subprocess.call(sys.argv[3:]))  # the child inherits the job (and its CPU cap)
