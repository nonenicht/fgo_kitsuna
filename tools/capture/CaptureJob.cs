// Windows PowerShell 5.1 没有 Process.Kill(entireProcessTree)。
// 单文件 mitmdump 的启动器和实际监听端口的进程可能不同。
// 暂停启动器，加入本次独占的 Job 后才允许运行。Job 句柄不继承。
// PowerShell 被强制关闭时，Windows 也会随最后一个句柄回收整个 Job。
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public sealed class KitsunaCaptureJob : IDisposable {
    const uint KillOnClose = 0x2000, Suspended = 4, NoWindow = 0x08000000;
    const int ExtendedLimit = 9, BasicAccounting = 1;
    SafeFileHandle job, process;

    [StructLayout(LayoutKind.Sequential)]
    struct Limits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minWorkingSet, maxWorkingSet;
        public uint activeLimit;
        public UIntPtr affinity;
        public uint priority, scheduling;
        public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes;
        public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long user, kernel, periodUser, periodKernel;
        public uint faults, total, active, terminated;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Security { public int size; public IntPtr descriptor; public int inherit; }
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public int size;
        public IntPtr reserved, desktop, title;
        public uint x, y, width, height, cols, rows, fill, flags;
        public short show, reservedSize;
        public IntPtr reservedData, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Child { public IntPtr process, thread; public uint pid, tid; }

    [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern SafeFileHandle CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool SetInformationJobObject(SafeFileHandle job, int kind, ref Limits info, int size);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool QueryInformationJobObject(SafeFileHandle job, int kind, out Accounting info, int size, IntPtr used);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool AssignProcessToJobObject(SafeFileHandle job, SafeFileHandle process);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool TerminateJobObject(SafeFileHandle job, uint code);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool TerminateProcess(SafeFileHandle process, uint code);
    [DllImport("kernel32", SetLastError=true)]
    static extern uint ResumeThread(SafeFileHandle thread);
    [DllImport("kernel32", SetLastError=true)]
    static extern uint WaitForSingleObject(SafeFileHandle handle, uint millis);
    [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern SafeFileHandle CreateFile(string path, uint access, uint share, ref Security security,
        uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern bool CreateProcess(string exe, StringBuilder args, IntPtr ps, IntPtr ts,
        bool inherit, uint flags, IntPtr env, string cwd, ref Startup startup, out Child child);

    static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }

    // 直接写日志，避免重定向管道因子进程仍持有写端而阻止 PowerShell 退出。
    static SafeFileHandle Open(string path, bool input) {
        var sa = new Security { size = Marshal.SizeOf(typeof(Security)), inherit = 1 };
        var h = CreateFile(path, input ? 0x80000000u : 0x40000000u, 3, ref sa,
                           input ? 3u : 2u, 0, IntPtr.Zero);
        Check(!h.IsInvalid);
        return h;
    }

    // Windows argv 的引号规则。路径可以包含空格、非 ASCII 字符和结尾的反斜杠。
    static string Quote(string s) {
        var b = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in s) {
            if (c == '\\') { slashes++; continue; }
            b.Append('\\', c == '"' ? 2 * slashes + 1 : slashes);
            b.Append(c);
            slashes = 0;
        }
        return b.Append('\\', 2 * slashes).Append('"').ToString();
    }

    public KitsunaCaptureJob(string exe, string[] args, string log) {
        job = CreateJobObject(IntPtr.Zero, null);
        Check(!job.IsInvalid);
        try {
            var limits = new Limits { flags = KillOnClose };
            Check(SetInformationJobObject(job, ExtendedLimit, ref limits, Marshal.SizeOf(typeof(Limits))));
            var cmd = new StringBuilder(Quote(exe));
            foreach (string arg in args) cmd.Append(' ').Append(Quote(arg));
            using (var input = Open("NUL", true))
            using (var output = Open(log, false))
            using (var error = Open(log + ".err", false)) {
                var si = new Startup {
                    size = Marshal.SizeOf(typeof(Startup)), flags = 0x100,
                    input = input.DangerousGetHandle(), output = output.DangerousGetHandle(),
                    error = error.DangerousGetHandle()
                };
                Child child;
                Check(CreateProcess(exe, cmd, IntPtr.Zero, IntPtr.Zero, true,
                    Suspended | NoWindow, IntPtr.Zero, null, ref si, out child));
                process = new SafeFileHandle(child.process, true);
                using (var thread = new SafeFileHandle(child.thread, true)) {
                    try {
                        Check(AssignProcessToJobObject(job, process));
                        Check(ResumeThread(thread) != uint.MaxValue);
                    } catch {
                        // 加入失败时启动器仍暂停，不能留下未受管理的进程。
                        TerminateProcess(process, 1);
                        throw;
                    }
                }
            }
        } catch {
            if (process != null) process.Dispose();
            job.Dispose();
            throw;
        }
    }

    public bool HasExited {
        get {
            uint result = WaitForSingleObject(process, 0);
            Check(result != uint.MaxValue);
            return result == 0;
        }
    }

    public void Dispose() {
        if (job == null || job.IsClosed) return;
        try {
            Check(TerminateJobObject(job, 0));
            // 等到实际监听进程也结束，首次生成证书后马上还要复用端口。
            var timer = System.Diagnostics.Stopwatch.StartNew();
            while (true) {
                Accounting info;
                Check(QueryInformationJobObject(job, BasicAccounting, out info,
                    Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero));
                if (info.active == 0) break;
                if (timer.ElapsedMilliseconds >= 5000)
                    throw new TimeoutException("抓取进程未及时退出，请检查本次抓取日志。");
                Thread.Sleep(25);
            }
        } finally {
            job.Dispose();
            process.Dispose();
        }
    }
}
