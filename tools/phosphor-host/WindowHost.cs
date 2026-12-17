using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// The only process whose window can be attached here is the one we create.
// Keep its process handle alive through detach, including across desktop tab changes.
internal static class WindowHost {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr child);
    [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] static extern IntPtr GetStyle(IntPtr window, int index);
    [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW")] static extern IntPtr SetStyle(IntPtr window, int index, IntPtr style);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr data);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, LocationEvent callback, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] static extern uint MsgWaitForMultipleObjects(uint count, IntPtr[] handles, bool all, uint timeout, uint input);
    delegate void LocationEvent(IntPtr hook, uint kind, IntPtr window, int obj, int child, uint thread, uint time);
    struct Point { public int X, Y; }
    struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder name, int size);
    delegate bool Visit(IntPtr window, IntPtr data);

    static bool Owned(IntPtr window, Process process) {
        uint id;
        return !process.HasExited && GetWindowThreadProcessId(window, out id) != 0 && id == process.Id;
    }

    static bool IsMadrixEditor(IntPtr window, string title) {
        if (title.IndexOf("MADRIX", StringComparison.OrdinalIgnoreCase) < 0) return false;
        // The 5.8a editor itself is a resizable Windows dialog; splash screens and
        // startup prompts lack the editor's maximize and resize controls.
        const long editorStyle = 0x40000 | 0x10000;
        return (GetStyle(window, -16).ToInt64() & editorStyle) == editorStyle;
    }

    static IntPtr FindEditor(Process process, string product) {
        IntPtr editor = IntPtr.Zero;
        var clock = Stopwatch.StartNew();
        while (!process.HasExited && clock.Elapsed.TotalSeconds < 30 && editor == IntPtr.Zero) {
            EnumWindows(delegate(IntPtr window, IntPtr ignored) {
                if (!Owned(window, process) || GetParent(window) != IntPtr.Zero) return true;
                var name = new StringBuilder(128);
                GetWindowText(window, name, name.Capacity);
                string title = name.ToString();
                bool editorTitle = product == "QLC+" ? title.StartsWith("Q Light Controller Plus", StringComparison.Ordinal) :
                    product == "MADRIX 5" ? IsMadrixEditor(window, title) : title.EndsWith("Phosphor VJ", StringComparison.Ordinal);
                if (!editorTitle) return true;
                editor = window;
                return false;
            }, IntPtr.Zero);
            if (editor == IntPtr.Zero) Thread.Sleep(50);
        }
        return editor;
    }

    // Chromium's DirectComposition surface can cover a foreign WS_CHILD even when
    // Win32 reports it visible and routes clicks to it. Let DWM compose MADRIX as
    // a normal owned window, aligned with the workspace, retaining its native menu.
    static void RunOwnedEditor(Process process, IntPtr editor, IntPtr owner) {
        var style = GetStyle(editor, -16);
        var originalOwner = GetParent(editor);
        Rect original;
        if (!GetWindowRect(editor, out original)) throw new InvalidOperationException("无法读取灯控窗口位置。");
        int[] bounds = null;
        uint pid;
        var ownerThread = GetWindowThreadProcessId(owner, out pid);
        if (ownerThread == 0) throw new InvalidOperationException("联动台窗口已关闭。");
        Func<bool> place = delegate {
            if (bounds == null || IsIconic(owner) || !IsWindowVisible(owner)) return true;
            var point = new Point { X = bounds[0], Y = bounds[1] };
            return ClientToScreen(owner, ref point) &&
                SetWindowPos(editor, IntPtr.Zero, point.X, point.Y, bounds[2], bounds[3], 0x0254) &&
                IsWindowVisible(editor);
        };
        bool moved = true;
        LocationEvent onMove = delegate(IntPtr hook, uint kind, IntPtr window, int obj, int child, uint thread, uint time) {
            if (window == owner && obj == 0 && child == 0 && Owned(editor, process)) moved = place();
        };
        const uint locationChanged = 0x800B;
        var hookId = SetWinEventHook(locationChanged, locationChanged, IntPtr.Zero, onMove, pid, ownerThread, 0);
        if (hookId == IntPtr.Zero) throw new InvalidOperationException("无法跟随联动台窗口移动。");
        try {
            ShowWindow(editor, 0);
            SetStyle(editor, -8, owner);
            if (GetParent(editor) != owner) throw new InvalidOperationException("无法将灯控编辑器放入联动台窗口。");
            SetStyle(editor, -16, new IntPtr((style.ToInt64() & ~0x40CF0000L) | 0x80000000L));
            SetWindowPos(editor, IntPtr.Zero, 0, 0, 0, 0, 0x37);
            Console.WriteLine("ready");
            while (Owned(editor, process)) {
                var read = Task.Run((Func<string>)Console.ReadLine);
                using (var signal = ((IAsyncResult)read).AsyncWaitHandle) {
                    var handles = new[] { signal.SafeWaitHandle.DangerousGetHandle(), process.Handle };
                    while (true) {
                        uint result = MsgWaitForMultipleObjects(2, handles, false, UInt32.MaxValue, 0x04FF);
                        if (result == 0) break;
                        if (result == 1) return;
                        if (result != 2) throw new InvalidOperationException("无法读取灯控窗口状态。");
                        System.Windows.Forms.Application.DoEvents();
                        if (!moved) throw new InvalidOperationException("无法移动灯控窗口。");
                    }
                }
                var line = read.Result;
                if (line == null || line == "close") break;
                if (line == "hide") { bounds = null; ShowWindow(editor, 0); }
                else {
                    bounds = Array.ConvertAll(line.Split(' '), int.Parse);
                    if (!place()) throw new InvalidOperationException("无法显示灯控窗口。");
                }
                Console.WriteLine("ok");
            }
        } finally {
            UnhookWinEvent(hookId);
            GC.KeepAlive(onMove);
            if (Owned(editor, process)) {
                ShowWindow(editor, 0);
                SetStyle(editor, -8, originalOwner);
                SetStyle(editor, -16, style);
                SetWindowPos(editor, IntPtr.Zero, original.Left, original.Top, original.Right - original.Left,
                    original.Bottom - original.Top, 0x0274);
            }
        }
    }

    static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            var parent = new IntPtr(long.Parse(args[0]));
            string product = args[2];
            bool lamp = product == "MADRIX 5" || product == "QLC+";
            var info = new ProcessStartInfo(args[1]) { UseShellExecute = false, WindowStyle = lamp ? ProcessWindowStyle.Normal : ProcessWindowStyle.Hidden, WorkingDirectory = Path.GetDirectoryName(args[1]) };
            if (lamp) {
                string executable = product == "QLC+" ? "qlcplus5.exe" : "MADRIX.exe";
                if (!String.Equals(Path.GetFileName(args[1]), executable, StringComparison.OrdinalIgnoreCase) ||
                    (product == "MADRIX 5" && FileVersionInfo.GetVersionInfo(args[1]).ProductMajorPart != 5))
                    throw new InvalidOperationException("请选择对应的灯控主程序 " + executable + "。");
                foreach (var other in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(executable))) using (other) {
                    if (!other.HasExited && String.Equals(other.MainModule.FileName, args[1], StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException(product + " 已在独立窗口运行。可继续使用该窗口；要嵌入，请先保存并退出原窗口，再点重新打开。");
                }
            } else {
                info.EnvironmentVariables["PHOSPHOR_PROFILE"] = "tblink-vj";
                info.EnvironmentVariables["PHOSPHOR_LANG"] = "zh-CN";
                info.EnvironmentVariables["PHOSPHOR_NO_UPDATE_CHECK"] = "1";
            }
            using (var process = Process.Start(info)) {
                var window = FindEditor(process, product);
                if (window == IntPtr.Zero) {
                    if (lamp) throw new InvalidOperationException("尚未找到 " + product + " 主窗口。请查看原版软件的启动提示，再从文件菜单退出并重新打开。");
                    if (!process.HasExited) process.CloseMainWindow();
                    throw new InvalidOperationException("Phosphor 未打开编辑窗口，请检查显卡驱动和安装文件。");
                }
                if (lamp) { RunOwnedEditor(process, window, parent); return 0; }
                var style = GetStyle(window, -16);
                bool attached = false;
                try {
                    ShowWindow(window, 0);
                    SetStyle(window, -16, new IntPtr((style.ToInt64() & ~0x80CF0000L) | 0x40000000L));
                    SetParent(window, parent);
                    attached = GetAncestor(window, 1) == parent;
                    if (!attached) throw new InvalidOperationException("无法将 Phosphor 放入联动台窗口。");
                    Console.WriteLine("ready");
                    while (Owned(window, process)) {
                        var read = Task.Run((Func<string>)Console.ReadLine);
                        while (!read.Wait(250) && !process.HasExited) { }
                        if (process.HasExited) break;
                        var line = read.Result;
                        if (line == null || line == "close") break;
                        if (line == "hide") {
                            // A hidden winit window can stop receiving redraws. Keep this child
                            // entirely outside its parent's client area so output and seeks keep running.
                            Rect size;
                            if (GetAncestor(window, 1) != parent || !GetWindowRect(window, out size) ||
                                !SetWindowPos(window, IntPtr.Zero, -Math.Max(1, size.Right - size.Left) - 1, 0, 0, 0, 0x55))
                                throw new InvalidOperationException("无法将 VJ 切到后台，请检查编辑器窗口。");
                        }
                        else {
                            var rect = Array.ConvertAll(line.Split(' '), int.Parse);
                            if (!SetWindowPos(window, IntPtr.Zero, rect[0], rect[1], rect[2], rect[3], 0x70))
                                throw new InvalidOperationException("Phosphor 工作区尺寸更新失败。");
                        }
                        Console.WriteLine("ok");
                    }
                } finally {
                    if (Owned(window, process)) {
                        if (attached) SetParent(window, IntPtr.Zero);
                        SetStyle(window, -16, style);
                        SetWindowPos(window, IntPtr.Zero, 0, 0, 0, 0, 0x37);
                        ShowWindow(window, 5);
                        PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero);
                    }
                }
            }
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
