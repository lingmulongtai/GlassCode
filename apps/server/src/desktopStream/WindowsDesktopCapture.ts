// @effect-diagnostics nodeBuiltinImport:off - Synchronous SHA-256 hashing of embedded C# helper source.
import * as NodeCrypto from "node:crypto";
import {
  DesktopStreamError,
  type DesktopParsecInfo,
  type DesktopStreamFocusWindowOutput,
  type DesktopStreamListSourcesOutput,
} from "@t3tools/contracts/desktopStream";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import {
  parseHelperFocusJson,
  parseHelperSourcesJson,
  spawnDesktopHelperStream,
  type DesktopCaptureBackend,
  type DesktopStreamStartOptions,
} from "./DesktopCaptureBackend.ts";

const WINDOWS_DESKTOP_HELPER_CS_SOURCE = String.raw`using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace GlassCodeDesktopHelper
{
    internal static class Program
    {
        private const uint GCJP_MAGIC = 0x47434A50;
        private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        private const int DWMWA_CLOAKED = 14;
        private const int GWL_EXSTYLE = -20;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_APPWINDOW = 0x00040000;
        private const int SW_RESTORE = 9;
        private const uint PW_RENDERFULLCONTENT = 0x00000002;
        private const uint MONITORINFOF_PRIMARY = 0x00000001;
        private const int CURSOR_SHOWING = 0x00000001;
        private const uint DI_NORMAL = 0x0003;

        private const int SM_XVIRTUALSCREEN = 76;
        private const int SM_YVIRTUALSCREEN = 77;
        private const int SM_CXVIRTUALSCREEN = 78;
        private const int SM_CYVIRTUALSCREEN = 79;

        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;

        private const uint MOUSEEVENTF_MOVE = 0x0001;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;
        private const uint MOUSEEVENTF_HWHEEL = 0x01000;
        private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
        private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_UNICODE = 0x0004;

        private const ushort VK_SHIFT = 0x10;
        private const ushort VK_CONTROL = 0x11;
        private const ushort VK_MENU = 0x12;
        private const ushort VK_LWIN = 0x5B;

        private static readonly object StdoutLock = new object();
        private static readonly object StderrLock = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
            public int Width { get { return Right - Left; } }
            public int Height { get { return Bottom - Top; } }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct MONITORINFOEX
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string szDevice;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct CURSORINFO
        {
            public int cbSize;
            public int flags;
            public IntPtr hCursor;
            public POINT ptScreenPos;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ICONINFO
        {
            public bool fIcon;
            public int xHotspot;
            public int yHotspot;
            public IntPtr hbmMask;
            public IntPtr hbmColor;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public InputUnion U;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFOEX lpmi);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("user32.dll")]
        private static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        private static extern bool GetCursorInfo(ref CURSORINFO pci);

        [DllImport("user32.dll")]
        private static extern bool GetIconInfo(IntPtr hIcon, out ICONINFO piconinfo);

        [DllImport("user32.dll")]
        private static extern bool DrawIconEx(
            IntPtr hdc,
            int xLeft,
            int yTop,
            IntPtr hIcon,
            int cxWidth,
            int cyHeight,
            uint istepIfAniCur,
            IntPtr hbrFlickerFreeDraw,
            uint diFlags);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr hObject);

        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        private sealed class DisplayEntry
        {
            public string Id;
            public string Title;
            public RECT Bounds;
            public bool IsPrimary;
            public int Index;
        }

        private static void EnableDpiAwareness()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (HANDLE)-4
                if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
                {
                    SetProcessDPIAware();
                }
            }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }
        }

        private static void EmitStderr(Dictionary<string, object> payload)
        {
            string line = Json.Serialize(payload) + "\n";
            lock (StderrLock)
            {
                Console.Error.Write(line);
                Console.Error.Flush();
            }
        }

        private static bool IsBlender(string appName, string title)
        {
            return (!string.IsNullOrEmpty(appName) && appName.IndexOf("blender", StringComparison.OrdinalIgnoreCase) >= 0) ||
                   (!string.IsNullOrEmpty(title) && title.IndexOf("blender", StringComparison.OrdinalIgnoreCase) >= 0);
        }

        private static List<DisplayEntry> EnumerateDisplays()
        {
            var displays = new List<DisplayEntry>();
            int index = 0;
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr hMonitor, IntPtr hdcMonitor, ref RECT rect, IntPtr data)
            {
                var info = new MONITORINFOEX { cbSize = Marshal.SizeOf(typeof(MONITORINFOEX)) };
                if (GetMonitorInfo(hMonitor, ref info))
                {
                    bool primary = (info.dwFlags & MONITORINFOF_PRIMARY) != 0;
                    string id = string.IsNullOrEmpty(info.szDevice) ? "display-" + index : info.szDevice;
                    string title = primary ? "Main Display" : "Display " + (index + 1);
                    displays.Add(new DisplayEntry
                    {
                        Id = id,
                        Title = title,
                        Bounds = info.rcMonitor,
                        IsPrimary = primary,
                        Index = index
                    });
                    index++;
                }
                return true;
            }, IntPtr.Zero);
            displays.Sort((a, b) => a.IsPrimary != b.IsPrimary ? (a.IsPrimary ? -1 : 1) : a.Index.CompareTo(b.Index));
            return displays;
        }

        private static bool TryGetWindowBounds(IntPtr hwnd, out RECT rect)
        {
            if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out rect, Marshal.SizeOf(typeof(RECT))) == 0 &&
                rect.Width > 0 && rect.Height > 0)
            {
                return true;
            }
            return GetWindowRect(hwnd, out rect) && rect.Width > 0 && rect.Height > 0;
        }

        private static int RunSources()
        {
            var displays = EnumerateDisplays();
            var sources = new List<Dictionary<string, object>>();
            foreach (var d in displays)
            {
                sources.Add(new Dictionary<string, object>
                {
                    { "id", d.Id },
                    { "kind", "display" },
                    { "title", d.Title },
                    { "appName", "Windows" },
                    { "bounds", new Dictionary<string, object> {
                        { "x", d.Bounds.Left },
                        { "y", d.Bounds.Top },
                        { "width", d.Bounds.Width },
                        { "height", d.Bounds.Height }
                    }},
                    { "isPrimary", d.IsPrimary },
                    { "displayIndex", d.Index }
                });
            }

            var blenderWindows = new List<Dictionary<string, object>>();
            var otherWindows = new List<Dictionary<string, object>>();
            var procNameCache = new Dictionary<uint, string>();

            EnumWindows(delegate (IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;

                int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
                if ((exStyle & WS_EX_TOOLWINDOW) != 0 && (exStyle & WS_EX_APPWINDOW) == 0) return true;

                int cloaked = 0;
                if (DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0)
                {
                    return true;
                }

                int len = GetWindowTextLength(hWnd);
                if (len <= 0) return true;
                var sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString().Trim();
                if (string.IsNullOrEmpty(title)) return true;

                RECT rect;
                if (!TryGetWindowBounds(hWnd, out rect)) return true;
                if (rect.Width < 120 || rect.Height < 80) return true;

                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                string appName;
                if (!procNameCache.TryGetValue(pid, out appName))
                {
                    try { appName = Process.GetProcessById((int)pid).ProcessName; }
                    catch { appName = "Window"; }
                    procNameCache[pid] = appName;
                }

                bool blender = IsBlender(appName, title);
                var entry = new Dictionary<string, object>
                {
                    { "id", hWnd.ToInt64().ToString(CultureInfo.InvariantCulture) },
                    { "kind", "window" },
                    { "title", title },
                    { "appName", appName },
                    { "processId", (int)pid },
                    { "bounds", new Dictionary<string, object> {
                        { "x", rect.Left },
                        { "y", rect.Top },
                        { "width", rect.Width },
                        { "height", rect.Height }
                    }},
                    { "isBlender", blender }
                };
                if (blender) blenderWindows.Add(entry);
                else otherWindows.Add(entry);
                return true;
            }, IntPtr.Zero);

            sources.AddRange(blenderWindows);
            sources.AddRange(otherWindows);

            var payload = new Dictionary<string, object>
            {
                { "screenRecordingPermission", "granted" },
                { "accessibilityPermission", "granted" },
                { "sources", sources }
            };
            Console.WriteLine(Json.Serialize(payload));
            return 0;
        }

        private static bool FocusWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;
            if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
            IntPtr fg = GetForegroundWindow();
            uint fgPid, targetPid;
            uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
            uint targetThread = GetWindowThreadProcessId(hwnd, out targetPid);
            bool attached = false;
            if (fgThread != 0 && targetThread != 0 && fgThread != targetThread)
            {
                attached = AttachThreadInput(fgThread, targetThread, true);
            }
            BringWindowToTop(hwnd);
            bool ok = SetForegroundWindow(hwnd);
            if (attached)
            {
                AttachThreadInput(fgThread, targetThread, false);
            }
            return ok;
        }

        private static int RunFocus(string idString)
        {
            long raw;
            if (!long.TryParse(idString, NumberStyles.Integer, CultureInfo.InvariantCulture, out raw))
            {
                Console.WriteLine("{\"ok\":false}");
                return 0;
            }
            bool ok = FocusWindow(new IntPtr(raw));
            Console.WriteLine(ok ? "{\"ok\":true}" : "{\"ok\":false}");
            return 0;
        }

        private static ImageCodecInfo GetJpegEncoder()
        {
            foreach (var codec in ImageCodecInfo.GetImageEncoders())
            {
                if (codec.MimeType == "image/jpeg") return codec;
            }
            return null;
        }

        private static void DrawCursorOnBitmap(Bitmap bitmap, RECT captureBounds)
        {
            try
            {
                var cursorInfo = new CURSORINFO { cbSize = Marshal.SizeOf(typeof(CURSORINFO)) };
                if (!GetCursorInfo(ref cursorInfo)) return;
                if ((cursorInfo.flags & CURSOR_SHOWING) == 0 || cursorInfo.hCursor == IntPtr.Zero) return;

                int cx = cursorInfo.ptScreenPos.X;
                int cy = cursorInfo.ptScreenPos.Y;
                if (cx < captureBounds.Left - 128 || cx > captureBounds.Right + 128 ||
                    cy < captureBounds.Top - 128 || cy > captureBounds.Bottom + 128)
                {
                    return;
                }

                int hotspotX = 0;
                int hotspotY = 0;
                ICONINFO iconInfo;
                if (GetIconInfo(cursorInfo.hCursor, out iconInfo))
                {
                    try
                    {
                        hotspotX = iconInfo.xHotspot;
                        hotspotY = iconInfo.yHotspot;
                    }
                    finally
                    {
                        if (iconInfo.hbmMask != IntPtr.Zero) DeleteObject(iconInfo.hbmMask);
                        if (iconInfo.hbmColor != IntPtr.Zero) DeleteObject(iconInfo.hbmColor);
                    }
                }

                int drawX = cx - captureBounds.Left - hotspotX;
                int drawY = cy - captureBounds.Top - hotspotY;
                using (var g = Graphics.FromImage(bitmap))
                {
                    IntPtr hdc = g.GetHdc();
                    try
                    {
                        DrawIconEx(hdc, drawX, drawY, cursorInfo.hCursor, 0, 0, 0, IntPtr.Zero, DI_NORMAL);
                    }
                    finally
                    {
                        g.ReleaseHdc(hdc);
                    }
                }
            }
            catch
            {
            }
        }

        private static bool WriteGcjpFrame(Stream stdout, int width, int height, byte[] jpegBytes, int jpegLen)
        {
            if (width <= 0 || height <= 0 || width > 65535 || height > 65535 || jpegLen <= 0) return true;
            var header = new byte[12];
            header[0] = (byte)((GCJP_MAGIC >> 24) & 0xFF);
            header[1] = (byte)((GCJP_MAGIC >> 16) & 0xFF);
            header[2] = (byte)((GCJP_MAGIC >> 8) & 0xFF);
            header[3] = (byte)(GCJP_MAGIC & 0xFF);
            header[4] = (byte)((width >> 8) & 0xFF);
            header[5] = (byte)(width & 0xFF);
            header[6] = (byte)((height >> 8) & 0xFF);
            header[7] = (byte)(height & 0xFF);
            header[8] = (byte)((jpegLen >> 24) & 0xFF);
            header[9] = (byte)((jpegLen >> 16) & 0xFF);
            header[10] = (byte)((jpegLen >> 8) & 0xFF);
            header[11] = (byte)(jpegLen & 0xFF);

            try
            {
                lock (StdoutLock)
                {
                    stdout.Write(header, 0, header.Length);
                    stdout.Write(jpegBytes, 0, jpegLen);
                    stdout.Flush();
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void MapToVirtualDesktop(double px, double py, out int absX, out int absY)
        {
            int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, GetSystemMetrics(SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, GetSystemMetrics(SM_CYVIRTUALSCREEN));
            double nx = ((px - vx) * 65535.0) / Math.Max(1, vw - 1);
            double ny = ((py - vy) * 65535.0) / Math.Max(1, vh - 1);
            absX = (int)Math.Max(0, Math.Min(65535, Math.Round(nx)));
            absY = (int)Math.Max(0, Math.Min(65535, Math.Round(ny)));
        }

        private static INPUT MakeKeyInput(ushort vk, ushort scan, uint flags)
        {
            return new INPUT
            {
                type = INPUT_KEYBOARD,
                U = new InputUnion
                {
                    ki = new KEYBDINPUT { wVk = vk, wScan = scan, dwFlags = flags }
                }
            };
        }

        private static INPUT MakeMouseInput(int dx, int dy, uint mouseData, uint flags)
        {
            return new INPUT
            {
                type = INPUT_MOUSE,
                U = new InputUnion
                {
                    mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = mouseData, dwFlags = flags }
                }
            };
        }

        private static bool TryMapWindowsKey(string key, out ushort vk, out bool extended, out bool forceShift)
        {
            extended = false;
            forceShift = key.Length == 1 && key[0] >= 'A' && key[0] <= 'Z';
            string lower = key.ToLowerInvariant();
            if (lower.Length == 1)
            {
                char c = lower[0];
                if (c >= 'a' && c <= 'z') { vk = (ushort)('A' + (c - 'a')); return true; }
                if (c >= '0' && c <= '9') { vk = (ushort)c; return true; }
                switch (c)
                {
                    case ' ': vk = 0x20; return true;
                    case ';': vk = 0xBA; return true;
                    case '=': vk = 0xBB; return true;
                    case ',': vk = 0xBC; return true;
                    case '-': vk = 0xBD; return true;
                    case '.': vk = 0xBE; return true;
                    case '/': vk = 0xBF; return true;
                    case '\x60': vk = 0xC0; return true;
                    case '[': vk = 0xDB; return true;
                    case '\\': vk = 0xDC; return true;
                    case ']': vk = 0xDD; return true;
                    case '\'': vk = 0xDE; return true;
                }
            }
            switch (lower)
            {
                case "backspace": vk = 0x08; return true;
                case "tab": vk = 0x09; return true;
                case "enter": case "return": vk = 0x0D; return true;
                case "escape": vk = 0x1B; return true;
                case "space": vk = 0x20; return true;
                case "pageup": vk = 0x21; extended = true; return true;
                case "pagedown": vk = 0x22; extended = true; return true;
                case "end": vk = 0x23; extended = true; return true;
                case "home": vk = 0x24; extended = true; return true;
                case "arrowleft": vk = 0x25; extended = true; return true;
                case "arrowup": vk = 0x26; extended = true; return true;
                case "arrowright": vk = 0x27; extended = true; return true;
                case "arrowdown": vk = 0x28; extended = true; return true;
                case "delete": vk = 0x2E; extended = true; return true;
                case "numpad0": vk = 0x60; return true;
                case "numpad1": vk = 0x61; return true;
                case "numpad2": vk = 0x62; return true;
                case "numpad3": vk = 0x63; return true;
                case "numpad4": vk = 0x64; return true;
                case "numpad5": vk = 0x65; return true;
                case "numpad6": vk = 0x66; return true;
                case "numpad7": vk = 0x67; return true;
                case "numpad8": vk = 0x68; return true;
                case "numpad9": vk = 0x69; return true;
                case "numpadmultiply": vk = 0x6A; return true;
                case "numpadadd": vk = 0x6B; return true;
                case "numpadsubtract": vk = 0x6D; return true;
                case "numpaddecimal": vk = 0x6E; return true;
                case "numpaddivide": vk = 0x6F; extended = true; return true;
                case "numpadenter": vk = 0x0D; extended = true; return true;
                case "f1": vk = 0x70; return true;
                case "f2": vk = 0x71; return true;
                case "f3": vk = 0x72; return true;
                case "f4": vk = 0x73; return true;
                case "f5": vk = 0x74; return true;
                case "f6": vk = 0x75; return true;
                case "f7": vk = 0x76; return true;
                case "f8": vk = 0x77; return true;
                case "f9": vk = 0x78; return true;
                case "f10": vk = 0x79; return true;
                case "f11": vk = 0x7A; return true;
                case "f12": vk = 0x7B; return true;
            }
            vk = 0;
            return false;
        }

        private static List<ushort> ExtractModifierVks(Dictionary<string, object> mods, bool forceShift)
        {
            var list = new List<ushort>();
            if (forceShift || (mods != null && mods.ContainsKey("shift") && Convert.ToBoolean(mods["shift"]))) list.Add(VK_SHIFT);
            if (mods != null && mods.ContainsKey("ctrl") && Convert.ToBoolean(mods["ctrl"])) list.Add(VK_CONTROL);
            if (mods != null && mods.ContainsKey("alt") && Convert.ToBoolean(mods["alt"])) list.Add(VK_MENU);
            if (mods != null && mods.ContainsKey("meta") && Convert.ToBoolean(mods["meta"])) list.Add(VK_LWIN);
            return list;
        }

        private static int RunStream(string[] args)
        {
            string kind = "display";
            string id = "";
            int fps = 15;
            int maxDim = 1280;
            double quality = 0.72;

            for (int i = 0; i < args.Length; i++)
            {
                if (i + 1 < args.Length)
                {
                    switch (args[i])
                    {
                        case "--kind": kind = args[++i]; break;
                        case "--id": id = args[++i]; break;
                        case "--fps": int.TryParse(args[++i], NumberStyles.Integer, CultureInfo.InvariantCulture, out fps); break;
                        case "--max-dim": int.TryParse(args[++i], NumberStyles.Integer, CultureInfo.InvariantCulture, out maxDim); break;
                        case "--quality": double.TryParse(args[++i], NumberStyles.Float, CultureInfo.InvariantCulture, out quality); break;
                    }
                }
            }
            fps = Math.Max(1, Math.Min(30, fps));
            maxDim = Math.Max(320, Math.Min(1920, maxDim));
            quality = Math.Max(0.4, Math.Min(0.9, quality));

            IntPtr targetHwnd = IntPtr.Zero;
            if (kind == "window")
            {
                long rawHwnd;
                if (!long.TryParse(id, NumberStyles.Integer, CultureInfo.InvariantCulture, out rawHwnd) ||
                    !IsWindow(new IntPtr(rawHwnd)))
                {
                    EmitStderr(new Dictionary<string, object> {
                        { "type", "error" },
                        { "code", "source_not_found" },
                        { "message", "Requested window was not found." }
                    });
                    return 3;
                }
                targetHwnd = new IntPtr(rawHwnd);
            }
            else if (kind != "display")
            {
                EmitStderr(new Dictionary<string, object> {
                    { "type", "error" },
                    { "code", "source_not_found" },
                    { "message", "Invalid capture kind." }
                });
                return 3;
            }

            Func<RECT?> resolveBounds = delegate ()
            {
                if (kind == "window")
                {
                    if (!IsWindow(targetHwnd)) return null;
                    RECT r;
                    if (!TryGetWindowBounds(targetHwnd, out r)) return null;
                    return r;
                }
                var displays = EnumerateDisplays();
                foreach (var d in displays)
                {
                    if (string.Equals(d.Id, id, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(d.Index.ToString(CultureInfo.InvariantCulture), id, StringComparison.OrdinalIgnoreCase))
                    {
                        return d.Bounds;
                    }
                }
                return displays.Count > 0 ? (RECT?)displays[0].Bounds : null;
            };

            var initialRect = resolveBounds();
            if (!initialRect.HasValue)
            {
                EmitStderr(new Dictionary<string, object> {
                    { "type", "error" },
                    { "code", "source_not_found" },
                    { "message", "Requested display or window was not found." }
                });
                return 3;
            }

            var cfgLock = new object();
            bool running = true;
            RECT currentBounds = initialRect.Value;
            var boundsLock = new object();

            var stdinThread = new Thread(delegate ()
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null)
                    {
                        if (string.IsNullOrWhiteSpace(line)) continue;
                        Dictionary<string, object> cmd;
                        try { cmd = Json.Deserialize<Dictionary<string, object>>(line); }
                        catch { continue; }
                        if (cmd == null || !cmd.ContainsKey("type")) continue;
                        string type = Convert.ToString(cmd["type"]);

                        if (type == "configure")
                        {
                            lock (cfgLock)
                            {
                                if (cmd.ContainsKey("fps")) fps = Math.Max(1, Math.Min(30, Convert.ToInt32(cmd["fps"])));
                                if (cmd.ContainsKey("maxDim")) maxDim = Math.Max(320, Math.Min(1920, Convert.ToInt32(cmd["maxDim"])));
                                if (cmd.ContainsKey("quality")) quality = Math.Max(0.4, Math.Min(0.9, Convert.ToDouble(cmd["quality"])));
                            }
                            continue;
                        }

                        if (type == "focus")
                        {
                            if (kind == "window") FocusWindow(targetHwnd);
                            continue;
                        }

                        RECT b;
                        lock (boundsLock) { b = currentBounds; }
                        var mods = cmd.ContainsKey("modifiers") ? cmd["modifiers"] as Dictionary<string, object> : null;

                        if (type == "mouse")
                        {
                            string action = Convert.ToString(cmd["action"]);
                            double nx = Math.Max(0.0, Math.Min(1.0, Convert.ToDouble(cmd["x"])));
                            double ny = Math.Max(0.0, Math.Min(1.0, Convert.ToDouble(cmd["y"])));
                            string button = cmd.ContainsKey("button") ? Convert.ToString(cmd["button"]) : "left";
                            int clickCount = cmd.ContainsKey("clickCount") ? Math.Max(1, Math.Min(5, Convert.ToInt32(cmd["clickCount"]))) : 1;
                            int absX, absY;
                            MapToVirtualDesktop(b.Left + nx * b.Width, b.Top + ny * b.Height, out absX, out absY);

                            var inputs = new List<INPUT>();
                            var modVks = ExtractModifierVks(mods, false);
                            bool wrapModifiers = (action == "down" || action == "up") && modVks.Count > 0;
                            if (wrapModifiers && action == "down")
                            {
                                foreach (var mv in modVks) inputs.Add(MakeKeyInput(mv, 0, 0));
                            }

                            uint baseFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
                            if (action == "move")
                            {
                                inputs.Add(MakeMouseInput(absX, absY, 0, baseFlags));
                            }
                            else if (action == "down")
                            {
                                uint downFlag = button == "middle" ? MOUSEEVENTF_MIDDLEDOWN : (button == "right" ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN);
                                uint upFlag = button == "middle" ? MOUSEEVENTF_MIDDLEUP : (button == "right" ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP);
                                for (int c = 0; c < clickCount - 1; c++)
                                {
                                    inputs.Add(MakeMouseInput(absX, absY, 0, baseFlags | downFlag));
                                    inputs.Add(MakeMouseInput(absX, absY, 0, baseFlags | upFlag));
                                }
                                inputs.Add(MakeMouseInput(absX, absY, 0, baseFlags | downFlag));
                            }
                            else if (action == "up")
                            {
                                uint upFlag = button == "middle" ? MOUSEEVENTF_MIDDLEUP : (button == "right" ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP);
                                inputs.Add(MakeMouseInput(absX, absY, 0, baseFlags | upFlag));
                                if (wrapModifiers)
                                {
                                    for (int m = modVks.Count - 1; m >= 0; m--) inputs.Add(MakeKeyInput(modVks[m], 0, KEYEVENTF_KEYUP));
                                }
                            }
                            if (inputs.Count > 0) SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
                        }
                        else if (type == "wheel")
                        {
                            double nx = Math.Max(0.0, Math.Min(1.0, Convert.ToDouble(cmd["x"])));
                            double ny = Math.Max(0.0, Math.Min(1.0, Convert.ToDouble(cmd["y"])));
                            double dx = Convert.ToDouble(cmd["deltaX"]);
                            double dy = Convert.ToDouble(cmd["deltaY"]);
                            int absX, absY;
                            MapToVirtualDesktop(b.Left + nx * b.Width, b.Top + ny * b.Height, out absX, out absY);
                            var inputs = new List<INPUT>();
                            var modVks = ExtractModifierVks(mods, false);
                            foreach (var mv in modVks) inputs.Add(MakeKeyInput(mv, 0, 0));
                            inputs.Add(MakeMouseInput(absX, absY, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK));
                            if (Math.Abs(dy) > 0.001)
                            {
                                int delta = (int)Math.Round(-dy);
                                inputs.Add(MakeMouseInput(0, 0, unchecked((uint)delta), MOUSEEVENTF_WHEEL));
                            }
                            if (Math.Abs(dx) > 0.001)
                            {
                                int delta = (int)Math.Round(dx);
                                inputs.Add(MakeMouseInput(0, 0, unchecked((uint)delta), MOUSEEVENTF_HWHEEL));
                            }
                            for (int m = modVks.Count - 1; m >= 0; m--) inputs.Add(MakeKeyInput(modVks[m], 0, KEYEVENTF_KEYUP));
                            SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
                        }
                        else if (type == "key")
                        {
                            string action = Convert.ToString(cmd["action"]);
                            string key = Convert.ToString(cmd["key"]);
                            ushort vk;
                            bool extended;
                            bool forceShift;
                            if (!TryMapWindowsKey(key, out vk, out extended, out forceShift)) continue;
                            var modVks = ExtractModifierVks(mods, forceShift);
                            uint ext = extended ? KEYEVENTF_EXTENDEDKEY : 0;
                            var inputs = new List<INPUT>();
                            if (action == "down")
                            {
                                foreach (var mv in modVks) inputs.Add(MakeKeyInput(mv, 0, 0));
                                inputs.Add(MakeKeyInput(vk, 0, ext));
                            }
                            else if (action == "up")
                            {
                                inputs.Add(MakeKeyInput(vk, 0, ext | KEYEVENTF_KEYUP));
                                for (int m = modVks.Count - 1; m >= 0; m--) inputs.Add(MakeKeyInput(modVks[m], 0, KEYEVENTF_KEYUP));
                            }
                            else
                            {
                                foreach (var mv in modVks) inputs.Add(MakeKeyInput(mv, 0, 0));
                                inputs.Add(MakeKeyInput(vk, 0, ext));
                                inputs.Add(MakeKeyInput(vk, 0, ext | KEYEVENTF_KEYUP));
                                for (int m = modVks.Count - 1; m >= 0; m--) inputs.Add(MakeKeyInput(modVks[m], 0, KEYEVENTF_KEYUP));
                            }
                            SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
                        }
                        else if (type == "text")
                        {
                            string text = Convert.ToString(cmd["text"]);
                            if (string.IsNullOrEmpty(text)) continue;
                            var inputs = new List<INPUT>(text.Length * 2);
                            foreach (char ch in text)
                            {
                                inputs.Add(MakeKeyInput(0, ch, KEYEVENTF_UNICODE));
                                inputs.Add(MakeKeyInput(0, ch, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
                            }
                            SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
                        }
                    }
                }
                catch { }
                finally
                {
                    lock (cfgLock) { running = false; }
                }
            });
            stdinThread.IsBackground = true;
            stdinThread.Start();

            var jpegEncoder = GetJpegEncoder();
            if (jpegEncoder == null)
            {
                EmitStderr(new Dictionary<string, object> {
                    { "type", "error" },
                    { "code", "helper_failed" },
                    { "message", "JPEG encoder not available." }
                });
                return 1;
            }

            var stdout = Console.OpenStandardOutput();
            var watch = new Stopwatch();
            int lastWidth = 0;
            int lastHeight = 0;

            using (var ms = new MemoryStream(256 * 1024))
            {
                while (true)
                {
                    watch.Restart();
                    bool keepRunning;
                    int curFps;
                    int curMaxDim;
                    double curQuality;
                    lock (cfgLock)
                    {
                        keepRunning = running;
                        curFps = fps;
                        curMaxDim = maxDim;
                        curQuality = quality;
                    }
                    if (!keepRunning) break;

                    var maybeBounds = resolveBounds();
                    if (!maybeBounds.HasValue)
                    {
                        EmitStderr(new Dictionary<string, object> {
                            { "type", "source_closed" },
                            { "message", "The captured window or display closed." }
                        });
                        break;
                    }
                    var rect = maybeBounds.Value;
                    lock (boundsLock) { currentBounds = rect; }

                    if (kind == "window" && IsIconic(targetHwnd))
                    {
                        Thread.Sleep(150);
                        continue;
                    }

                    int rawW = Math.Max(2, rect.Width);
                    int rawH = Math.Max(2, rect.Height);
                    double scale = Math.Max(rawW, rawH) > curMaxDim ? (double)curMaxDim / Math.Max(rawW, rawH) : 1.0;
                    int outW = Math.Max(2, (int)Math.Round(rawW * scale));
                    int outH = Math.Max(2, (int)Math.Round(rawH * scale));
                    if (outW % 2 != 0) outW = Math.Max(2, outW - 1);
                    if (outH % 2 != 0) outH = Math.Max(2, outH - 1);

                    try
                    {
                        using (var rawBmp = new Bitmap(rawW, rawH, PixelFormat.Format32bppArgb))
                        {
                            bool captured = false;
                            if (kind == "window")
                            {
                                using (var g = Graphics.FromImage(rawBmp))
                                {
                                    IntPtr hdc = g.GetHdc();
                                    try
                                    {
                                        captured = PrintWindow(targetHwnd, hdc, PW_RENDERFULLCONTENT);
                                    }
                                    finally
                                    {
                                        g.ReleaseHdc(hdc);
                                    }
                                    if (!captured)
                                    {
                                        g.CopyFromScreen(rect.Left, rect.Top, 0, 0, new Size(rawW, rawH), CopyPixelOperation.SourceCopy);
                                        captured = true;
                                    }
                                }
                            }
                            else
                            {
                                using (var g = Graphics.FromImage(rawBmp))
                                {
                                    g.CopyFromScreen(rect.Left, rect.Top, 0, 0, new Size(rawW, rawH), CopyPixelOperation.SourceCopy);
                                    captured = true;
                                }
                            }

                            if (captured)
                            {
                                DrawCursorOnBitmap(rawBmp, rect);
                                Bitmap toEncode = rawBmp;
                                Bitmap scaledBmp = null;
                                if (outW != rawW || outH != rawH)
                                {
                                    scaledBmp = new Bitmap(outW, outH, PixelFormat.Format24bppRgb);
                                    using (var sg = Graphics.FromImage(scaledBmp))
                                    {
                                        sg.InterpolationMode = InterpolationMode.HighQualityBilinear;
                                        sg.DrawImage(rawBmp, 0, 0, outW, outH);
                                    }
                                    toEncode = scaledBmp;
                                }
                                try
                                {
                                    ms.SetLength(0);
                                    using (var encParams = new EncoderParameters(1))
                                    {
                                        encParams.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Round(curQuality * 100.0));
                                        toEncode.Save(ms, jpegEncoder, encParams);
                                    }
                                    if (outW != lastWidth || outH != lastHeight)
                                    {
                                        lastWidth = outW;
                                        lastHeight = outH;
                                        EmitStderr(new Dictionary<string, object> {
                                            { "type", "meta" },
                                            { "width", outW },
                                            { "height", outH }
                                        });
                                    }
                                    if (!WriteGcjpFrame(stdout, outW, outH, ms.GetBuffer(), (int)ms.Length))
                                    {
                                        break;
                                    }
                                }
                                finally
                                {
                                    if (scaledBmp != null) scaledBmp.Dispose();
                                }
                            }
                        }
                    }
                    catch { }

                    int targetMs = Math.Max(1, (int)Math.Round(1000.0 / curFps));
                    int remaining = targetMs - (int)watch.ElapsedMilliseconds;
                    if (remaining > 1) Thread.Sleep(remaining);
                }
            }

            return 0;
        }

        [STAThread]
        public static int Main(string[] args)
        {
            EnableDpiAwareness();
            if (args.Length == 0)
            {
                EmitStderr(new Dictionary<string, object> { { "type", "error" }, { "code", "invalid_command" }, { "message", "Missing subcommand." } });
                return 1;
            }
            switch (args[0])
            {
                case "sources":
                    return RunSources();
                case "focus":
                    return RunFocus(args.Length > 1 ? args[1] : "");
                case "stream":
                    var rest = new string[args.Length - 1];
                    Array.Copy(args, 1, rest, 0, rest.Length);
                    return RunStream(rest);
                default:
                    EmitStderr(new Dictionary<string, object> { { "type", "error" }, { "code", "invalid_command" }, { "message", "Unknown subcommand." } });
                    return 1;
            }
        }
    }
}
`;

function windowsHelperSourceHash(): string {
  return NodeCrypto.createHash("sha256")
    .update(WINDOWS_DESKTOP_HELPER_CS_SOURCE)
    .digest("hex")
    .slice(0, 16);
}

export function windowsHelperBinaryName(): string {
  return `glasscode-win-desktop-helper-${windowsHelperSourceHash()}.exe`;
}

export function windowsCscCandidates(env: NodeJS.ProcessEnv): ReadonlyArray<string> {
  const winDir = env.SystemRoot || env.WINDIR || "C:\\Windows";
  return [
    `${winDir}\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe`,
    `${winDir}\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe`,
    "csc.exe",
  ];
}

export const makeWindowsDesktopCaptureBackend = Effect.fn("desktopStream.makeWindowsBackend")(
  function* (
    cacheDir: string,
    env: NodeJS.ProcessEnv,
  ): Effect.fn.Return<
    DesktopCaptureBackend,
    never,
    FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
  > {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const processRunner = yield* ProcessRunner.ProcessRunner;
    const compileSemaphore = yield* Semaphore.make(1);

    const hash = windowsHelperSourceHash();
    const binaryPath = path.join(cacheDir, `glasscode-win-desktop-helper-${hash}.exe`);
    const sourcePath = path.join(cacheDir, `glasscode-win-desktop-helper-${hash}.cs`);

    const resolveCsc = Effect.fn("desktopStream.windows.resolveCsc")(function* () {
      const candidates = windowsCscCandidates(env);
      for (const candidate of candidates) {
        if (candidate === "csc.exe") return candidate;
        const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));
        if (exists) return candidate;
      }
      return "csc.exe";
    });

    const ensureCompiled = Effect.fn("desktopStream.windows.ensureCompiled")(function* () {
      return yield* compileSemaphore.withPermits(1)(
        Effect.gen(function* () {
          const exists = yield* fs.exists(binaryPath).pipe(Effect.orElseSucceed(() => false));
          if (exists) return binaryPath;

          yield* fs.makeDirectory(cacheDir, { recursive: true }).pipe(
            Effect.mapError(
              (cause) =>
                new DesktopStreamError({
                  operation: "stream",
                  reason: "helper_compile_failed",
                  cause,
                }),
            ),
          );

          yield* fs.writeFileString(sourcePath, WINDOWS_DESKTOP_HELPER_CS_SOURCE).pipe(
            Effect.mapError(
              (cause) =>
                new DesktopStreamError({
                  operation: "stream",
                  reason: "helper_compile_failed",
                  cause,
                }),
            ),
          );

          const csc = yield* resolveCsc();
          const tempBinaryPath = `${binaryPath}.tmp-${process.pid}-${NodeCrypto.randomBytes(4).toString("hex")}.exe`;
          const compileResult = yield* processRunner
            .run({
              command: csc,
              args: [
                "/nologo",
                "/optimize+",
                "/target:exe",
                "/r:System.Drawing.dll",
                "/r:System.Web.Extensions.dll",
                `/out:${tempBinaryPath}`,
                sourcePath,
              ],
              timeout: "90 seconds",
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new DesktopStreamError({
                    operation: "stream",
                    reason: "helper_compile_failed",
                    cause,
                  }),
              ),
            );

          if (compileResult.code !== 0) {
            yield* fs.remove(tempBinaryPath).pipe(Effect.ignore);
            return yield* new DesktopStreamError({
              operation: "stream",
              reason: "helper_compile_failed",
              ...(compileResult.code === null ? {} : { exitCode: compileResult.code }),
              cause: compileResult.stderr || compileResult.stdout,
            });
          }

          yield* fs.rename(tempBinaryPath, binaryPath).pipe(
            Effect.mapError(
              (cause) =>
                new DesktopStreamError({
                  operation: "stream",
                  reason: "helper_compile_failed",
                  cause,
                }),
            ),
          );

          return binaryPath;
        }),
      );
    });

    const listSources = Effect.fn("desktopStream.windows.listSources")(function* (
      parsec: DesktopParsecInfo,
    ): Effect.fn.Return<DesktopStreamListSourcesOutput, DesktopStreamError> {
      const helper = yield* ensureCompiled();
      const result = yield* processRunner
        .run({
          command: helper,
          args: ["sources"],
          timeout: "10 seconds",
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new DesktopStreamError({
                operation: "listSources",
                reason: "helper_failed",
                cause,
              }),
          ),
        );

      if (result.code !== 0) {
        return yield* new DesktopStreamError({
          operation: "listSources",
          reason: "helper_failed",
          ...(result.code === null ? {} : { exitCode: result.code }),
          cause: result.stderr,
        });
      }

      const parsed = parseHelperSourcesJson(result.stdout);
      if (parsed === null) {
        return yield* new DesktopStreamError({
          operation: "listSources",
          reason: "helper_failed",
          cause: "Invalid JSON from Windows desktop helper.",
        });
      }

      return {
        sources: parsed.sources,
        capabilities: {
          supported: true,
          platform: "win32",
          canCaptureDisplays: true,
          canCaptureWindows: true,
          canControlInput: true,
          screenRecordingPermission: "granted",
          accessibilityPermission: "granted",
          preferredEncoding: "jpeg",
          parsec,
        },
      };
    });

    const focusWindow = Effect.fn("desktopStream.windows.focusWindow")(function* (
      sourceId: string,
    ): Effect.fn.Return<DesktopStreamFocusWindowOutput, DesktopStreamError> {
      const helper = yield* ensureCompiled();
      const result = yield* processRunner
        .run({
          command: helper,
          args: ["focus", sourceId],
          timeout: "10 seconds",
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new DesktopStreamError({
                operation: "focusWindow",
                reason: "helper_failed",
                cause,
              }),
          ),
        );

      if (result.code !== 0) {
        return yield* new DesktopStreamError({
          operation: "focusWindow",
          reason: "helper_failed",
          ...(result.code === null ? {} : { exitCode: result.code }),
          cause: result.stderr,
        });
      }

      return parseHelperFocusJson(result.stdout) ?? { ok: false };
    });

    const startStream = Effect.fn("desktopStream.windows.startStream")(function* (
      options: DesktopStreamStartOptions,
    ) {
      const helper = yield* ensureCompiled();
      return yield* spawnDesktopHelperStream(helper, options);
    });

    return {
      platform: "win32",
      listSources,
      focusWindow,
      startStream,
    };
  },
);
