// Live system stats recorder/viewer scripts, probe/install bootstrap builders, and base64 frame codec.
import {
  buildMacosSystemMonitorScript as buildMacosScriptWithVersion,
  compactBackfillFrames,
  computeCpuUsage,
  parseDfVolumes,
  parseFramesLog,
  parseIoregDisk,
  parseIoregGpu,
  parseNetstat,
  parsePmsetBattery,
  parsePsTop,
  parseSwVers,
  parseVmStat,
  type FrameLogEntry,
  type MacosCpuInfoLike,
  type MacosDiskTotals,
  type MacosNetTotals,
} from "./systemMonitorMacos.ts";

export {
  compactBackfillFrames,
  computeCpuUsage,
  parseDfVolumes,
  parseFramesLog,
  parseIoregDisk,
  parseIoregGpu,
  parseNetstat,
  parsePmsetBattery,
  parsePsTop,
  parseSwVers,
  parseVmStat,
  type FrameLogEntry,
  type MacosCpuInfoLike,
  type MacosDiskTotals,
  type MacosNetTotals,
};

export const SYSTEM_MONITOR_SCRIPT_VERSION = "5";
const SYSTEM_MONITOR_DEFAULT_INTERVAL_MS = 2_000;
const SYSTEM_MONITOR_DEFAULT_HISTORY = 90;
const SYSTEM_MONITOR_INSTALL_MARKER = "@@SM-INSTALL@@";
const SYSTEM_MONITOR_UNSUPPORTED_MARKER = "@@SM-UNSUPPORTED@@";

export type SystemMonitorOs = "windows" | "darwin" | "linux" | "unknown";

export function isSystemMonitorSupportedOs(os: SystemMonitorOs): os is "windows" | "darwin" {
  return os === "windows" || os === "darwin";
}

export interface SystemMonitorVolume {
  readonly name: string;
  readonly label: string;
  readonly size: number;
  readonly free: number;
}

export interface SystemMonitorProcess {
  readonly name: string;
  readonly cpu: number;
  readonly mem: number;
}

export interface SystemMonitorSample {
  readonly v?: number;
  readonly t: number;
  readonly static: {
    readonly host: string;
    readonly os: string;
    readonly cpuName: string;
    readonly cores: number;
    readonly threads: number;
    readonly memTotal: number;
  };
  readonly uptime: number;
  readonly processes: number;
  readonly cpu: {
    readonly total: number;
    readonly cores: readonly number[];
    readonly mhz: number;
    /** °C; absent in frames from recorders before script version 5. */
    readonly temp?: number | null;
  };
  readonly mem: { readonly used: number; readonly total: number };
  readonly disk: {
    readonly read: number;
    readonly write: number;
    readonly active: number;
    readonly volumes: readonly SystemMonitorVolume[];
  };
  readonly net: { readonly down: number; readonly up: number };
  readonly gpu: {
    readonly name: string;
    readonly util: number | null;
    readonly memUtil: number | null;
    readonly memUsed: number | null;
    readonly memTotal: number | null;
    readonly temp: number | null;
    readonly power: number | null;
    readonly clockMhz: number | null;
  } | null;
  readonly battery: { readonly percent: number; readonly charging: boolean } | null;
  readonly top: readonly SystemMonitorProcess[];
  readonly sampleMs: number;
}

const WINDOWS_SYSTEM_MONITOR_SCRIPT = String.raw`param([string]$Mode = 'record')
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$intervalMs = __INTERVAL_MS__
$history = __HISTORY__
$scriptVersion = '__VERSION__'
$dir = [IO.Path]::Combine($env:USERPROFILE, '.glasscode', 'system-monitor')
[IO.Directory]::CreateDirectory($dir) | Out-Null
$recPath = [IO.Path]::Combine($dir, 'recorder.ps1')
$verFile = [IO.Path]::Combine($dir, 'version')
$frmFile = [IO.Path]::Combine($dir, 'frames.log')
$pidFile = [IO.Path]::Combine($dir, 'recorder.pid')
$hbFile = [IO.Path]::Combine($dir, 'viewer.heartbeat')
$utf8 = New-Object Text.UTF8Encoding($false)

function Write-Atomic($p, $t) {
  $tmp = "$p.$PID.tmp"
  [IO.File]::WriteAllText($tmp, $t, $utf8)
  for ($i = 0; $i -lt 4; $i++) {
    try {
      if ([IO.File]::Exists($p)) { [IO.File]::Replace($tmp, $p, $null, $true) } else { [IO.File]::Move($tmp, $p) }
      return
    } catch { Start-Sleep -Milliseconds 25 }
  }
  try { [IO.File]::Delete($p) } catch {}
  try { [IO.File]::Move($tmp, $p) } catch {}
}

function Read-Text($p) {
  if (-not [IO.File]::Exists($p)) { return '' }
  try {
    $fs = [IO.File]::Open($p, 3, 1, 7)
    try { (New-Object IO.StreamReader($fs, $utf8)).ReadToEnd() } finally { $fs.Dispose() }
  } catch { '' }
}

function Read-Lines($p) {
  $list = New-Object Collections.Generic.List[string]
  $ls = (Read-Text $p).Split([char]10)
  # The last piece is empty, or a line the recorder is still appending.
  for ($i = 0; $i -lt $ls.Length - 1; $i++) { $list.Add($ls[$i].TrimEnd([char]13)) }
  return ,$list
}

function Touch-Hb { Write-Atomic $hbFile ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString()) }

function Parse-Frames($lines) {
  $out = New-Object Collections.Generic.List[object]
  foreach ($l in $lines) {
    $i = $l.IndexOf(' ')
    if ($i -le 0) { continue }
    $t = [int64]0
    if (-not [int64]::TryParse($l.Substring(0, $i), [ref]$t)) { continue }
    $b = $l.Substring($i + 1).Trim()
    if ($b.Length -lt 16 -or $b -notmatch '^[A-Za-z0-9+/=]+$') { continue }
    $out.Add(@($t, $b))
  }
  return ,$out
}

function Encode-B64($f) {
  $j = $f | ConvertTo-Json -Compress -Depth 5
  $a = [regex]::Replace($j, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
  return [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($a))
}

function Write-Frame($b64) {
  $w = [regex]::Replace($b64, '.{200}', '$0' + [Environment]::NewLine)
  [Console]::Out.WriteLine('@@SM:' + [Environment]::NewLine + $w + [Environment]::NewLine + ':MS@@')
  [Console]::Out.Flush()
}

function Compact-Frame($b64) {
  try {
    $o = ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))) | ConvertFrom-Json
    $o.top = @()
    if ($o.disk) { $o.disk.volumes = @() }
    if ($o.cpu -and $o.cpu.cores -isnot [Array]) { $o.cpu.cores = @($o.cpu.cores) }
    return Encode-B64 $o
  } catch { return $b64 }
}

function Test-Rec {
  $raw = Read-Text $pidFile
  if (-not $raw) { return $false }
  try { $info = $raw | ConvertFrom-Json } catch { return $false }
  if (-not $info -or "$($info.version)" -ne $scriptVersion -or -not $info.pid) { return $false }
  try {
    $pr = [Diagnostics.Process]::GetProcessById([int]$info.pid)
    try { return -not $pr.HasExited } finally { $pr.Dispose() }
  } catch { return $false }
}

function Start-Rec {
  $su = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
  $cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $recPath + '"'
  Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; ProcessStartupInformation = $su } | Out-Null
}

if ($Mode -eq 'view') {
  Touch-Hb
  if (-not (Test-Rec)) { Start-Rec }
  $lastT = [int64]0
  $init = Parse-Frames (Read-Lines $frmFile)
  if ($init.Count -gt 0) {
    $tot = 0; foreach ($e in $init) { $tot += $e[1].Length }
    $cmp = $tot -gt 240000 -and $init.Count -gt 1
    for ($i = 0; $i -lt $init.Count; $i++) {
      Write-Frame ($(if ($cmp -and $i -lt ($init.Count - 1)) { Compact-Frame $init[$i][1] } else { $init[$i][1] }))
      if ($init[$i][0] -gt $lastT) { $lastT = $init[$i][0] }
    }
  }
  $vc = [Diagnostics.Stopwatch]::StartNew()
  $lhb = $vc.ElapsedMilliseconds; $lf = $vc.ElapsedMilliseconds
  while ($true) {
    Start-Sleep -Milliseconds ($(if ($lastT -eq 0) { 350 } else { 1000 }))
    $nm = $vc.ElapsedMilliseconds
    if (($nm - $lhb) -ge 4000) { Touch-Hb; $lhb = $nm }
    foreach ($e in (Parse-Frames (Read-Lines $frmFile))) {
      if ($e[0] -gt $lastT) { Write-Frame $e[1]; $lastT = $e[0]; $lf = $nm }
    }
    if (($nm - $lf) -ge 10000 -and -not (Test-Rec)) { Start-Rec; $lf = $nm }
  }
  exit 0
}

$cn = $false
$mx = New-Object Threading.Mutex($true, 'Local\GlassCodeSystemMonitor', [ref]$cn)
$aq = $cn
if (-not $aq) { try { $aq = $mx.WaitOne(5000) } catch [Threading.AbandonedMutexException] { $aq = $true } }
if (-not $aq) { $mx.Dispose(); exit 0 }

try {
  Write-Atomic $pidFile (([ordered]@{ pid = $PID; version = $scriptVersion }) | ConvertTo-Json -Compress)
  if (-not [IO.File]::Exists($hbFile)) { Touch-Hb }

  $ring = New-Object Collections.Generic.List[string]
  foreach ($e in (Parse-Frames (Read-Lines $frmFile))) { $ring.Add("$($e[0]) $($e[1])") }
  while ($ring.Count -gt $history) { $ring.RemoveAt(0) }

  Add-Type -AssemblyName Microsoft.VisualBasic, System.Windows.Forms
  Add-Type -TypeDefinition @'
using System;using System.Collections.Generic;using System.Runtime.InteropServices;
public static class SmProc{
[DllImport("ntdll.dll")]static extern int NtQuerySystemInformation(int c,IntPtr b,int l,out int r);
static Dictionary<long,Tuple<string,long>> prev=new Dictionary<long,Tuple<string,long>>();
static IntPtr buf=IntPtr.Zero;static int bl=524288;
public static object[] Sample(double ems,int th){
if(IntPtr.Size!=8)return new object[]{0,new object[0]};
if(buf==IntPtr.Zero)buf=Marshal.AllocHGlobal(bl);
int ret;
while(true){
int st=NtQuerySystemInformation(5,buf,bl,out ret);
if(st==0)break;
if((uint)st==0xC0000004){Marshal.FreeHGlobal(buf);bl=Math.Max(bl*2,ret+65536);buf=Marshal.AllocHGlobal(bl);}
else return new object[]{0,new object[0]};
}
var next=new Dictionary<long,Tuple<string,long>>(512);
var top=new List<Tuple<string,double,long>>(512);
int cnt=0;long off=0;
while(true){
IntPtr p=new IntPtr(buf.ToInt64()+off);
int nxt=Marshal.ReadInt32(p,0);
long cpu=Marshal.ReadInt64(p,40)+Marshal.ReadInt64(p,48);
short nl=Marshal.ReadInt16(p,56);IntPtr np=Marshal.ReadIntPtr(p,64);
long pid=Marshal.ReadIntPtr(p,80).ToInt64();long ws=Marshal.ReadIntPtr(p,144).ToInt64();
string nm=(nl>0&&np!=IntPtr.Zero)?Marshal.PtrToStringUni(np,nl/2):"Idle";
if(nm.EndsWith(".exe",StringComparison.OrdinalIgnoreCase))nm=nm.Substring(0,nm.Length-4);
cnt++;next[pid]=Tuple.Create(nm,cpu);
if(pid!=0&&nm!="Idle"){
Tuple<string,long> o;
double ms=(prev.TryGetValue(pid,out o)&&o.Item1==nm&&cpu>=o.Item2)?(cpu-o.Item2)/10000.0:0.0;
top.Add(Tuple.Create(nm,ms,ws));
}
if(nxt==0)break;off+=nxt;
}
prev=next;
top.Sort((a,b)=>{int d=b.Item2.CompareTo(a.Item2);return d!=0?d:b.Item3.CompareTo(a.Item3);});
int n=Math.Min(8,top.Count);var res=new object[n];
for(int i=0;i<n;i++){
var m=new Dictionary<string,object>(3);
m["name"]=top[i].Item1;m["cpu"]=Math.Round(100.0*top[i].Item2/ems/th,1);m["mem"]=top[i].Item3;
res[i]=m;
}
return new object[]{cnt,res};
}}
'@
  $comp = New-Object Microsoft.VisualBasic.Devices.ComputerInfo
  $cim = New-CimSession
  $ci0 = @(Get-CimInstance -CimSession $cim Win32_Processor)[0]
  $th = [math]::Max(1, [int]$ci0.NumberOfLogicalProcessors)
  $boot = (Get-CimInstance -CimSession $cim Win32_OperatingSystem).LastBootUpTime
  $clk = [Diagnostics.Stopwatch]::StartNew()
  $st = [ordered]@{
    host = $env:COMPUTERNAME
    os = "$($comp.OSFullName) $([Environment]::OSVersion.Version)".Trim()
    cpuName = "$($ci0.Name)".Trim()
    cores = [int]$ci0.NumberOfCores
    threads = $th
    memTotal = [int64]$comp.TotalPhysicalMemory
  }
  $smi = (Get-Command nvidia-smi -ErrorAction SilentlyContinue).Source
  $inv = [Globalization.CultureInfo]::InvariantCulture
  function To-Num($v) { $d = 0.0; if ([double]::TryParse("$v", 167, $inv, [ref]$d)) { $d } else { $null } }
  function Get-Net {
    $dn = [int64]0; $up = [int64]0
    foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      if ($n.OperationalStatus -ne 'Up' -or $n.NetworkInterfaceType -eq 'Loopback') { continue }
      $s = $n.GetIPStatistics(); $dn += $s.BytesReceived; $up += $s.BytesSent
    }
    @($dn, $up)
  }
  function Get-Vols {
    $vs = New-Object Collections.Generic.List[object]
    foreach ($d in [IO.DriveInfo]::GetDrives()) {
      if ($d.DriveType -eq 'Fixed' -and $d.IsReady) {
        $vs.Add([ordered]@{ name = $d.Name.TrimEnd('\'); label = "$($d.VolumeLabel)"; size = [int64]$d.TotalSize; free = [int64]$d.TotalFreeSpace })
      }
    }
    ,$vs
  }

  $lNet = Get-Net; $lTick = $clk.ElapsedMilliseconds; $lPTick = $lTick
  [SmProc]::Sample(1, $th) | Out-Null
  $vols = Get-Vols; $pCnt = 0; $top = @(); $gpu = $null; $ti = 0; $apd = $history
  Start-Sleep -Milliseconds ([math]::Min(400, $intervalMs))

  while ($true) {
    $iv = (Read-Text $verFile).Trim()
    if ($iv -and $iv -ne $scriptVersion) { break }
    if ([IO.File]::Exists($hbFile) -and (([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($hbFile)).TotalHours -gt 24)) { break }

    $t0 = $clk.ElapsedMilliseconds
    $info = @(Get-CimInstance -CimSession $cim Win32_PerfFormattedData_Counters_ProcessorInformation -Property Name,PercentProcessorTime,ProcessorFrequency,PercentProcessorPerformance)
    $tot = $null
    $cm = New-Object 'Collections.Generic.SortedDictionary[int,int]'
    foreach ($x in $info) {
      if ($x.Name -eq '_Total') { $tot = $x }
      elseif ($x.Name -match '^(\d+),(\d+)$') { $cm[([int]$Matches[1] * 10000) + [int]$Matches[2]] = [int]$x.PercentProcessorTime }
    }
    # New-Object arrays are PSObject-wrapped and ConvertTo-Json 5.1 emits them as {value,Count}.
    $cores = [int[]]@($cm.Values)
    $cs = 0; foreach ($v in $cores) { $cs += $v }
    # ACPI thermal zones need no admin rights (MSAcpi_ThermalZoneTemperature does); the hottest tracks the CPU.
    $tz = $null
    foreach ($z in @(Get-CimInstance -CimSession $cim Win32_PerfFormattedData_Counters_ThermalZoneInformation -Property Temperature,HighPrecisionTemperature)) {
      $k = if ($z.HighPrecisionTemperature -gt 0) { $z.HighPrecisionTemperature / 10 } else { [double]$z.Temperature }
      $c = [math]::Round($k - 273.15, 1)
      if ($c -gt 0 -and $c -lt 150 -and ($null -eq $tz -or $c -gt $tz)) { $tz = $c }
    }
    $dk = @(Get-CimInstance -CimSession $cim Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'" -Property DiskReadBytesPersec,DiskWriteBytesPersec,PercentIdleTime)[0]

    $now = $clk.ElapsedMilliseconds
    $ems = [math]::Max(1, $now - $lTick)
    $net = Get-Net
    if (($ti % 3) -eq 0) {
      $pr = [SmProc]::Sample([math]::Max(1, $now - $lPTick), $th)
      $pCnt = [int]$pr[0]; $top = $pr[1]; $lPTick = $now
    }
    if (($ti % 5) -eq 0) { $vols = Get-Vols }
    if ($smi -and (($ti % 2) -eq 0)) {
      $ln = @(& $smi --query-gpu=name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw,clocks.gr --format=csv,noheader,nounits)[0]
      if ($ln) {
        $p = $ln -split ',\s*'
        $gpu = [ordered]@{
          name = $p[0]; util = To-Num $p[1]; memUtil = To-Num $p[2]
          memUsed = (To-Num $p[3]) * 1MB; memTotal = (To-Num $p[4]) * 1MB
          temp = To-Num $p[5]; power = To-Num $p[6]; clockMhz = To-Num $p[7]
        }
      } else { $gpu = $null }
    }
    $ti++
    $pw = [Windows.Forms.SystemInformation]::PowerStatus
    $upSec = if ($boot) { [int64]((Get-Date) - $boot).TotalSeconds } else { 0 }
    $mhz = if ($tot) { [int]$tot.ProcessorFrequency * [double]$tot.PercentProcessorPerformance / 100 } else { 0 }
    $cTot = if ($cores.Length -gt 0) { [int][math]::Round($cs / $cores.Length) } elseif ($tot) { [int]$tot.PercentProcessorTime } else { 0 }
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $b64 = Encode-B64 ([ordered]@{
      v = 2; t = $ts; static = $st; uptime = $upSec; processes = $pCnt
      cpu = [ordered]@{ total = $cTot; cores = $cores; mhz = $mhz; temp = $tz }
      mem = [ordered]@{ used = $st.memTotal - [int64]$comp.AvailablePhysicalMemory; total = $st.memTotal }
      disk = [ordered]@{
        read = if ($dk) { [int64]$dk.DiskReadBytesPersec } else { 0 }
        write = if ($dk) { [int64]$dk.DiskWriteBytesPersec } else { 0 }
        active = if ($dk) { [math]::Max(0, 100 - [int]$dk.PercentIdleTime) } else { 0 }
        volumes = $vols
      }
      net = [ordered]@{
        down = [math]::Max([int64]0, [int64](1000 * ($net[0] - $lNet[0]) / $ems))
        up = [math]::Max([int64]0, [int64](1000 * ($net[1] - $lNet[1]) / $ems))
      }
      gpu = $gpu
      battery = if ($pw.BatteryChargeStatus -ne 'NoSystemBattery') {
        [ordered]@{ percent = [int]($pw.BatteryLifePercent * 100); charging = ("$($pw.PowerLineStatus)" -eq 'Online') }
      } else { $null }
      top = $top; sampleMs = $clk.ElapsedMilliseconds - $t0
    })
    $ring.Add("$ts $b64")
    while ($ring.Count -gt $history) { $ring.RemoveAt(0) }
    $nl = [string][char]10
    # Append each frame; rewrite the whole file once per history window to bound disk writes.
    $apd++
    if ($apd -ge $history) { Write-Atomic $frmFile ([string]::Join($nl, $ring) + $nl); $apd = 0 }
    else { try { [IO.File]::AppendAllText($frmFile, "$ts $b64$nl", $utf8) } catch {} }
    $lNet = $net; $lTick = $now
    $w = $intervalMs - ($clk.ElapsedMilliseconds - $t0)
    if ($w -gt 0) { Start-Sleep -Milliseconds $w }
  }
} finally {
  try { $mx.ReleaseMutex() } catch {}
  $mx.Dispose()
}
`;

export function buildWindowsSystemMonitorScript(
  intervalMs = SYSTEM_MONITOR_DEFAULT_INTERVAL_MS,
  historyLimit = SYSTEM_MONITOR_DEFAULT_HISTORY,
): string {
  return WINDOWS_SYSTEM_MONITOR_SCRIPT.replace("__INTERVAL_MS__", String(Math.round(intervalMs)))
    .replace("__HISTORY__", String(Math.round(historyLimit)))
    .replace("__VERSION__", SYSTEM_MONITOR_SCRIPT_VERSION)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .join("\n");
}

export function buildMacosSystemMonitorScript(
  intervalMs = SYSTEM_MONITOR_DEFAULT_INTERVAL_MS,
  historyLimit = SYSTEM_MONITOR_DEFAULT_HISTORY,
): string {
  return buildMacosScriptWithVersion({
    intervalMs,
    historyLimit,
    version: SYSTEM_MONITOR_SCRIPT_VERSION,
  });
}

/** Single-line -EncodedCommand form kept for callers sending one-shot commands outside ConPTY. */
export function buildSystemMonitorCommand(
  intervalMs = SYSTEM_MONITOR_DEFAULT_INTERVAL_MS,
  historyLimit = SYSTEM_MONITOR_DEFAULT_HISTORY,
): string {
  const script = buildWindowsSystemMonitorScript(intervalMs, historyLimit);
  // -EncodedCommand takes base64 of UTF-16LE; the script is ASCII, so each char is two bytes.
  let utf16 = "";
  for (let index = 0; index < script.length; index += 1) {
    utf16 += String.fromCharCode(script.charCodeAt(index), 0);
  }
  return `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${btoa(utf16)}\r`;
}

const BOOTSTRAP_CHUNK_CHARS = 320;

/**
 * Short probe command sent first on connect. If the current script version is already installed,
 * it starts the viewer immediately; otherwise it prints `@@SM-INSTALL@@` (or `@@SM-UNSUPPORTED@@`
 * on macOS when neither `node` nor an Electron parent runtime is available).
 */
export function buildSystemMonitorProbeCommand(os: SystemMonitorOs): string | null {
  if (os === "windows") {
    // Split the marker literal so shell echo never triggers install detection on a fast-path hit.
    return (
      `$d="$env:USERPROFILE\\.glasscode\\system-monitor";` +
      `if((((Get-Content "$d\\version" -Raw -EA 0)+'').Trim() -eq '${SYSTEM_MONITOR_SCRIPT_VERSION}') -and (Test-Path "$d\\recorder.ps1")){` +
      `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "$d\\recorder.ps1" -Mode view` +
      `}else{Write-Host('@@SM-'+'INSTALL@@')}\r`
    );
  }
  if (os === "darwin") {
    // Works in zsh and bash. Falls back from `node` in PATH to the server's Electron binary via PPID walk.
    const findNode =
      `unset HISTFILE;__sd="$HOME/.glasscode/system-monitor";__sn=$(command -v node 2>/dev/null);` +
      `if [ -z "$__sn" ];then __p=$PPID;__i=0;while [ $__i -lt 8 ]&&[ "\${__p:-0}" -gt 1 ];do ` +
      `__c=$(ps -o comm= -p "$__p" 2>/dev/null|sed 's/^ *//');` +
      `case "$__c" in */node|*.app/*|*[Ee]lectron*)if [ -x "$__c" ];then __sn="$__c";break;fi;;esac;` +
      `__p=$(ps -o ppid= -p "$__p" 2>/dev/null|tr -d ' ');__i=$((__i+1));done;fi`;
    const dispatch =
      `if [ -z "$__sn" ];then printf '%s%s\\n' '@@SM-' 'UNSUPPORTED@@';` +
      `elif [ -f "$__sd/recorder.mjs" ]&&[ "$(tr -d '[:space:]' < "$__sd/version" 2>/dev/null)" = "${SYSTEM_MONITOR_SCRIPT_VERSION}" ];` +
      `then ELECTRON_RUN_AS_NODE=1 "$__sn" "$__sd/recorder.mjs" view;` +
      `else printf '%s%s\\n' '@@SM-' 'INSTALL@@';fi`;
    return `${findNode}\n${dispatch}\r`;
  }
  return null;
}

/**
 * Streams the OS recorder/viewer script in short stdin lines so ConPTY never wraps or truncates
 * the payload, writes the script + version atomically, and launches the viewer.
 */
export function buildSystemMonitorInstallChunks(
  os: SystemMonitorOs,
  intervalMs = SYSTEM_MONITOR_DEFAULT_INTERVAL_MS,
  historyLimit = SYSTEM_MONITOR_DEFAULT_HISTORY,
): readonly string[] | null {
  if (os === "windows") {
    const encoded = btoa(buildWindowsSystemMonitorScript(intervalMs, historyLimit));
    const chunks: string[] = [
      "powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command -\r",
      "$__sm=''\r",
    ];
    for (let offset = 0; offset < encoded.length; offset += BOOTSTRAP_CHUNK_CHARS) {
      chunks.push(`$__sm+='${encoded.slice(offset, offset + BOOTSTRAP_CHUNK_CHARS)}'\r`);
    }
    chunks.push(
      `$d=Join-Path $env:USERPROFILE '.glasscode\\system-monitor';[IO.Directory]::CreateDirectory($d)|Out-Null;$p=Join-Path $d 'recorder.ps1'\r`,
    );
    chunks.push(
      `[IO.File]::WriteAllBytes("$p.$PID.tmp",[Convert]::FromBase64String($__sm));try{[IO.File]::Replace("$p.$PID.tmp",$p,$null,$true)}catch{[IO.File]::Delete($p);[IO.File]::Move("$p.$PID.tmp",$p)}\r`,
    );
    chunks.push(
      `[IO.File]::WriteAllText((Join-Path $d 'version'),'${SYSTEM_MONITOR_SCRIPT_VERSION}',(New-Object Text.UTF8Encoding($false)));powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "$p" -Mode view\r`,
    );
    return chunks;
  }
  if (os === "darwin") {
    const encoded = btoa(buildMacosSystemMonitorScript(intervalMs, historyLimit));
    const chunks: string[] = ["__sm=''\r"];
    for (let offset = 0; offset < encoded.length; offset += BOOTSTRAP_CHUNK_CHARS) {
      chunks.push(`__sm+='${encoded.slice(offset, offset + BOOTSTRAP_CHUNK_CHARS)}'\r`);
    }
    chunks.push(`__sd="$HOME/.glasscode/system-monitor";mkdir -p "$__sd"\r`);
    chunks.push(
      `printf %s "$__sm"|base64 --decode>"$__sd/recorder.mjs.$$.tmp"&&mv -f "$__sd/recorder.mjs.$$.tmp" "$__sd/recorder.mjs"\r`,
    );
    chunks.push(
      `printf '%s\\n' '${SYSTEM_MONITOR_SCRIPT_VERSION}'>"$__sd/version.$$.tmp"&&mv -f "$__sd/version.$$.tmp" "$__sd/version"\r`,
    );
    chunks.push(
      `[ -n "$__sn" ]||__sn=$(command -v node 2>/dev/null);ELECTRON_RUN_AS_NODE=1 "$__sn" "$__sd/recorder.mjs" view\r`,
    );
    return chunks;
  }
  return null;
}

/** Windows install chunks kept under the legacy name for existing callers. */
export function buildSystemMonitorBootstrapChunks(
  intervalMs = SYSTEM_MONITOR_DEFAULT_INTERVAL_MS,
  historyLimit = SYSTEM_MONITOR_DEFAULT_HISTORY,
): readonly string[] {
  return buildSystemMonitorInstallChunks("windows", intervalMs, historyLimit) ?? [];
}

export function formatSystemBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export const formatSystemRate = (bytesPerSecond: number): string =>
  `${formatSystemBytes(bytesPerSecond)}/s`;

export function formatSystemUptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h ${minutes}m`;
}

const FRAME_RE = /@@SM:([\s\S]*?):MS@@/g;
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// ConPTY may wrap long lines or interleave cursor sequences inside a frame.
const NOISE_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\s+/g;

export type SystemMonitorMarker = "install" | "unsupported";

export function detectSystemMonitorMarker(text: string): SystemMonitorMarker | null {
  const clean = text.replace(ANSI_RE, "");
  if (clean.includes(SYSTEM_MONITOR_UNSUPPORTED_MARKER)) return "unsupported";
  if (clean.includes(SYSTEM_MONITOR_INSTALL_MARKER)) return "install";
  return null;
}

/** Decodes every complete frame in `text`; `rest` is the unfinished tail to keep for the next read. */
export function extractSystemMonitorSamples(text: string): {
  readonly samples: SystemMonitorSample[];
  readonly rest: string;
} {
  const samples: SystemMonitorSample[] = [];
  let consumed = 0;
  for (const match of text.matchAll(FRAME_RE)) {
    consumed = match.index + match[0].length;
    try {
      const parsed = JSON.parse(atob(match[1]!.replace(NOISE_RE, ""))) as SystemMonitorSample;
      // The UI maps over these arrays, so a malformed frame must not reach it.
      if (
        parsed?.cpu &&
        parsed.mem &&
        Array.isArray(parsed.cpu.cores) &&
        Array.isArray(parsed.top) &&
        Array.isArray(parsed.disk?.volumes)
      ) {
        samples.push(parsed);
      }
    } catch {
      // A frame cut by a terminal reset is dropped; the next one arrives in a couple of seconds.
    }
  }
  const tail = text.slice(consumed);
  const open = tail.lastIndexOf("@@SM:");
  return { samples, rest: open === -1 ? "" : tail.slice(open) };
}
