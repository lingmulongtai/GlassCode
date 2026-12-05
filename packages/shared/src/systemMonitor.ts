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

export const SYSTEM_MONITOR_SCRIPT_VERSION = "2";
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
  readonly cpu: { readonly total: number; readonly cores: readonly number[]; readonly mhz: number };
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
$recorderPath = [IO.Path]::Combine($dir, 'recorder.ps1')
$versionFile = [IO.Path]::Combine($dir, 'version')
$framesFile = [IO.Path]::Combine($dir, 'frames.log')
$pidFile = [IO.Path]::Combine($dir, 'recorder.pid')
$hbFile = [IO.Path]::Combine($dir, 'viewer.heartbeat')
$utf8NoBom = New-Object Text.UTF8Encoding($false)

function Write-AtomicText($path, $text) {
  $tmp = "$path.$PID.tmp"
  [IO.File]::WriteAllText($tmp, $text, $utf8NoBom)
  for ($i = 0; $i -lt 4; $i++) {
    try {
      if ([IO.File]::Exists($path)) { [IO.File]::Replace($tmp, $path, $null, $true) } else { [IO.File]::Move($tmp, $path) }
      return
    } catch { Start-Sleep -Milliseconds 25 }
  }
  try { [IO.File]::Delete($path) } catch {}
  try { [IO.File]::Move($tmp, $path) } catch {}
}

function Read-SharedText($p) {
  if (-not [IO.File]::Exists($p)) { return '' }
  try {
    $fs = [IO.File]::Open($p, 3, 1, 7)
    try { (New-Object IO.StreamReader($fs, $utf8NoBom)).ReadToEnd() } finally { $fs.Dispose() }
  } catch { '' }
}

function Read-SharedLines($p) {
  $list = New-Object Collections.Generic.List[string]
  if (-not [IO.File]::Exists($p)) { return ,$list }
  try {
    $fs = [IO.File]::Open($p, 3, 1, 7)
    try {
      $sr = New-Object IO.StreamReader($fs, $utf8NoBom)
      while ($null -ne ($line = $sr.ReadLine())) { $list.Add($line) }
    } finally { $fs.Dispose() }
  } catch {}
  return ,$list
}

function Touch-Heartbeat {
  Write-AtomicText $hbFile ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString())
}

function Parse-FrameLines($lines) {
  $entries = New-Object Collections.Generic.List[object]
  foreach ($line in $lines) {
    $idx = $line.IndexOf(' ')
    if ($idx -le 0) { continue }
    $t = [int64]0
    if (-not [int64]::TryParse($line.Substring(0, $idx), [ref]$t)) { continue }
    $b64 = $line.Substring($idx + 1).Trim()
    if ($b64.Length -lt 16 -or $b64 -notmatch '^[A-Za-z0-9+/=]+$') { continue }
    $entries.Add(@($t, $b64))
  }
  return ,$entries
}

function Encode-FrameBase64($frame) {
  $json = $frame | ConvertTo-Json -Compress -Depth 5
  $ascii = [regex]::Replace($json, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
  return [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($ascii))
}

function Write-EncodedFrame($b64) {
  # ConPTY repaints the last column when it wraps a long line, duplicating a character, so keep lines short.
  $wrapped = [regex]::Replace($b64, '.{200}', '$0' + [Environment]::NewLine)
  [Console]::Out.WriteLine('@@SM:' + [Environment]::NewLine + $wrapped + [Environment]::NewLine + ':MS@@')
  [Console]::Out.Flush()
}

function Compact-FrameBase64($b64) {
  try {
    $raw = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
    $obj = $raw | ConvertFrom-Json
    $obj.top = @()
    if ($obj.disk) { $obj.disk.volumes = @() }
    if ($obj.cpu -and $obj.cpu.cores -isnot [Array]) { $obj.cpu.cores = @($obj.cpu.cores) }
    return Encode-FrameBase64 $obj
  } catch {
    return $b64
  }
}

function Test-RecorderRunning {
  $raw = Read-SharedText $pidFile
  if (-not $raw) { return $false }
  try { $info = $raw | ConvertFrom-Json } catch { return $false }
  if (-not $info -or "$($info.version)" -ne $scriptVersion -or -not $info.pid) { return $false }
  try {
    $proc = [Diagnostics.Process]::GetProcessById([int]$info.pid)
    try { return -not $proc.HasExited } finally { $proc.Dispose() }
  } catch {
    return $false
  }
}

function Start-DetachedRecorder {
  $su = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
  $cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $recorderPath + '"'
  Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; ProcessStartupInformation = $su } | Out-Null
}

if ($Mode -eq 'view') {
  Touch-Heartbeat
  if (-not (Test-RecorderRunning)) { Start-DetachedRecorder }
  $lastT = [int64]0
  $initial = Parse-FrameLines (Read-SharedLines $framesFile)
  if ($initial.Count -gt 0) {
    $totalBytes = 0
    foreach ($e in $initial) { $totalBytes += $e[1].Length }
    $compact = $totalBytes -gt 240000 -and $initial.Count -gt 1
    for ($i = 0; $i -lt $initial.Count; $i++) {
      $b64 = if ($compact -and $i -lt ($initial.Count - 1)) { Compact-FrameBase64 $initial[$i][1] } else { $initial[$i][1] }
      Write-EncodedFrame $b64
      if ($initial[$i][0] -gt $lastT) { $lastT = $initial[$i][0] }
    }
  }
  $vc = [Diagnostics.Stopwatch]::StartNew()
  $lastHb = $vc.ElapsedMilliseconds
  $lastFrameAt = $vc.ElapsedMilliseconds
  while ($true) {
    Start-Sleep -Milliseconds ($(if ($lastT -eq 0) { 350 } else { 1000 }))
    $nowMs = $vc.ElapsedMilliseconds
    if (($nowMs - $lastHb) -ge 4000) { Touch-Heartbeat; $lastHb = $nowMs }
    foreach ($e in (Parse-FrameLines (Read-SharedLines $framesFile))) {
      if ($e[0] -gt $lastT) { Write-EncodedFrame $e[1]; $lastT = $e[0]; $lastFrameAt = $nowMs }
    }
    if (($nowMs - $lastFrameAt) -ge 10000 -and -not (Test-RecorderRunning)) { Start-DetachedRecorder; $lastFrameAt = $nowMs }
  }
  exit 0
}

$createdNew = $false
$mutex = New-Object Threading.Mutex($true, 'Local\GlassCodeSystemMonitor', [ref]$createdNew)
$acquired = $createdNew
if (-not $acquired) {
  try { $acquired = $mutex.WaitOne(5000) } catch [Threading.AbandonedMutexException] { $acquired = $true }
}
if (-not $acquired) {
  $mutex.Dispose()
  exit 0
}

try {
  Write-AtomicText $pidFile (([ordered]@{ pid = $PID; version = $scriptVersion }) | ConvertTo-Json -Compress)
  if (-not [IO.File]::Exists($hbFile)) { Touch-Heartbeat }

  $ring = New-Object Collections.Generic.List[string]
  foreach ($entry in (Parse-FrameLines (Read-SharedLines $framesFile))) {
    $ring.Add("$($entry[0]) $($entry[1])")
  }
  while ($ring.Count -gt $history) { $ring.RemoveAt(0) }

  Add-Type -AssemblyName Microsoft.VisualBasic, System.Windows.Forms
  $computer = New-Object Microsoft.VisualBasic.Devices.ComputerInfo
  $cim = New-CimSession
  $cpuInfo = @(Get-CimInstance -CimSession $cim Win32_Processor)[0]
  $threads = [math]::Max(1, [int]$cpuInfo.NumberOfLogicalProcessors)
  $bootTime = (Get-CimInstance -CimSession $cim Win32_OperatingSystem).LastBootUpTime
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $static = [ordered]@{
    host = $env:COMPUTERNAME
    os = "$($computer.OSFullName) $([Environment]::OSVersion.Version)".Trim()
    cpuName = "$($cpuInfo.Name)".Trim()
    cores = [int]$cpuInfo.NumberOfCores
    threads = $threads
    memTotal = [int64]$computer.TotalPhysicalMemory
  }
  $smi = (Get-Command nvidia-smi -ErrorAction SilentlyContinue).Source
  $invariant = [Globalization.CultureInfo]::InvariantCulture
  function ConvertTo-Number($value) {
    $d = 0.0
    if ([double]::TryParse("$value", [Globalization.NumberStyles]::Float, $invariant, [ref]$d)) { $d } else { $null }
  }
  function Get-NetTotals {
    $down = [int64]0; $up = [int64]0
    foreach ($nic in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      if ($nic.OperationalStatus -ne 'Up' -or $nic.NetworkInterfaceType -eq 'Loopback') { continue }
      $stats = $nic.GetIPStatistics()
      $down += $stats.BytesReceived; $up += $stats.BytesSent
    }
    @($down, $up)
  }
  function Get-ProcessTimes {
    $map = @{}
    foreach ($p in [Diagnostics.Process]::GetProcesses()) {
      try {
        $cm = 0.0; try { $cm = $p.TotalProcessorTime.TotalMilliseconds } catch {}
        $map[$p.Id] = @($p.ProcessName, $cm, $p.WorkingSet64)
      } catch {} finally { $p.Dispose() }
    }
    $map
  }

  $lastNet = Get-NetTotals
  $lastProcs = Get-ProcessTimes
  $lastTick = $clock.ElapsedMilliseconds
  Start-Sleep -Milliseconds ([math]::Min(400, $intervalMs))

  while ($true) {
    $installedVersion = (Read-SharedText $versionFile).Trim()
    if ($installedVersion -and $installedVersion -ne $scriptVersion) { break }
    if ([IO.File]::Exists($hbFile)) {
      $hbAgeHours = ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($hbFile)).TotalHours
      if ($hbAgeHours -gt 24) { break }
    }

    $started = $clock.ElapsedMilliseconds
    $info = @(Get-CimInstance -CimSession $cim Win32_PerfFormattedData_Counters_ProcessorInformation)
    $total = $null
    $coreList = New-Object Collections.Generic.List[object]
    foreach ($item in $info) {
      if ($item.Name -eq '_Total') {
        $total = $item
      } elseif ($item.Name -match '^(\d+),(\d+)$') {
        $ck = ([int]$Matches[1] * 10000) + [int]$Matches[2]
        $coreList.Add(@($ck, [int]$item.PercentProcessorTime))
      }
    }
    $cores = @($coreList | Sort-Object { $_[0] } | ForEach-Object { $_[1] })
    $disk = Get-CimInstance -CimSession $cim Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'" | Select-Object -First 1

    $now = $clock.ElapsedMilliseconds
    $elapsedMs = [math]::Max(1, $now - $lastTick)
    $net = Get-NetTotals
    $procs = Get-ProcessTimes
    $topList = New-Object Collections.Generic.List[object]
    foreach ($e in $procs.GetEnumerator()) {
      $nm = $e.Value[0]
      if ($nm -eq 'Idle') { continue }
      $pr = $lastProcs[$e.Key]
      $cm = if ($pr -and $pr[0] -eq $nm) { $e.Value[1] - $pr[1] } else { 0.0 }
      $mb = [int64]$e.Value[2]
      if ($topList.Count -lt 8) { $topList.Add(@($nm, $cm, $mb)) } else {
        $mi = 0
        for ($j = 1; $j -lt 8; $j++) {
          if ($topList[$j][1] -lt $topList[$mi][1] -or ($topList[$j][1] -eq $topList[$mi][1] -and $topList[$j][2] -lt $topList[$mi][2])) { $mi = $j }
        }
        if ($cm -gt $topList[$mi][1] -or ($cm -eq $topList[$mi][1] -and $mb -gt $topList[$mi][2])) { $topList[$mi] = @($nm, $cm, $mb) }
      }
    }
    $top = @($topList | Sort-Object { -$_[1] }, { -$_[2] } | ForEach-Object {
      [ordered]@{ name = $_[0]; cpu = [math]::Round(100 * $_[1] / $elapsedMs / $threads, 1); mem = $_[2] }
    })

    $volumes = @([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady } | ForEach-Object {
      [ordered]@{ name = $_.Name.TrimEnd('\'); label = "$($_.VolumeLabel)"; size = [int64]$_.TotalSize; free = [int64]$_.TotalFreeSpace }
    })
    $gpu = $null
    if ($smi) {
      $line = & $smi --query-gpu=name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw,clocks.gr --format=csv,noheader,nounits | Select-Object -First 1
      if ($line) {
        $p = $line -split ',\s*'
        $gpu = [ordered]@{
          name = $p[0]; util = ConvertTo-Number $p[1]; memUtil = ConvertTo-Number $p[2]
          memUsed = (ConvertTo-Number $p[3]) * 1MB; memTotal = (ConvertTo-Number $p[4]) * 1MB
          temp = ConvertTo-Number $p[5]; power = ConvertTo-Number $p[6]; clockMhz = ConvertTo-Number $p[7]
        }
      }
    }
    $power = [Windows.Forms.SystemInformation]::PowerStatus
    $uptimeSec = if ($bootTime) { [int64]((Get-Date) - $bootTime).TotalSeconds } else { 0 }
    $mhz = if ($total) { [int]$total.ProcessorFrequency * [double]$total.PercentProcessorPerformance / 100 } else { 0 }
    $cpuSum = 0
    foreach ($c in $cores) { $cpuSum += $c }
    $cpuTotal = if ($cores.Count -gt 0) { [int][math]::Round($cpuSum / $cores.Count) } elseif ($total) { [int]$total.PercentProcessorTime } else { 0 }
    $diskRead = if ($disk) { [int64]$disk.DiskReadBytesPersec } else { 0 }
    $diskWrite = if ($disk) { [int64]$disk.DiskWriteBytesPersec } else { 0 }
    $diskActive = if ($disk) { [math]::Max(0, 100 - [int]$disk.PercentIdleTime) } else { 0 }
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $b64 = Encode-FrameBase64 ([ordered]@{
      v = 2
      t = $ts
      static = $static
      uptime = $uptimeSec
      processes = $procs.Count
      cpu = [ordered]@{
        total = $cpuTotal
        cores = $cores
        mhz = $mhz
      }
      mem = [ordered]@{ used = $static.memTotal - [int64]$computer.AvailablePhysicalMemory; total = $static.memTotal }
      disk = [ordered]@{
        read = $diskRead; write = $diskWrite
        active = $diskActive; volumes = $volumes
      }
      net = [ordered]@{
        down = [math]::Max([int64]0, [int64](1000 * ($net[0] - $lastNet[0]) / $elapsedMs))
        up = [math]::Max([int64]0, [int64](1000 * ($net[1] - $lastNet[1]) / $elapsedMs))
      }
      gpu = $gpu
      battery = if ($power.BatteryChargeStatus -ne 'NoSystemBattery') {
        [ordered]@{ percent = [int]($power.BatteryLifePercent * 100); charging = ("$($power.PowerLineStatus)" -eq 'Online') }
      } else { $null }
      top = $top
      sampleMs = $clock.ElapsedMilliseconds - $started
    })
    $ring.Add("$ts $b64")
    while ($ring.Count -gt $history) { $ring.RemoveAt(0) }
    $lf = [string][char]10
    Write-AtomicText $framesFile ([string]::Join($lf, $ring) + $lf)
    $lastNet = $net; $lastProcs = $procs; $lastTick = $now
    $wait = $intervalMs - ($clock.ElapsedMilliseconds - $started)
    if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
  }
} finally {
  try { $mutex.ReleaseMutex() } catch {}
  $mutex.Dispose()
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
      `__sd="$HOME/.glasscode/system-monitor";__sn=$(command -v node 2>/dev/null);` +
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
      if (parsed && typeof parsed === "object" && parsed.cpu && parsed.mem) samples.push(parsed);
    } catch {
      // A frame cut by a terminal reset is dropped; the next one arrives in a couple of seconds.
    }
  }
  const tail = text.slice(consumed);
  const open = tail.lastIndexOf("@@SM:");
  return { samples, rest: open === -1 ? "" : tail.slice(open) };
}
