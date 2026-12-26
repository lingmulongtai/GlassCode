// Live system stats recorder/viewer scripts, probe/install bootstrap builders, and base64 frame codec.
import {
  buildCompleteHourPoints,
  buildHistoryChunks,
  buildLongHistoryChunks,
  buildMacosLaunchAgentPlist,
  buildMacosSystemMonitorScript as buildMacosScriptWithVersion,
  compactBackfillFrames,
  compactConnectPayload,
  compactLongHistory,
  computeCpuUsage,
  computeMacosNet,
  parseDfVolumes,
  parseFramesLog,
  parseHardwarePorts,
  parseHistoryLog,
  parseIoregBattery,
  parseIoregDisk,
  parseIoregGpu,
  parseNetstat,
  parseNetstatInterfaces,
  parsePmsetBattery,
  parsePsGroups,
  parsePsTop,
  parseSwapUsage,
  parseSwVers,
  parseVmStat,
  parseVmStatDetail,
  type FrameLogEntry,
  type MacosCpuInfoLike,
  type MacosDiskTotals,
  type MacosHardwarePort,
  type MacosNetInterfaceRaw,
  type MacosNetTotals,
  type MacosVmStatDetail,
  type WireHistoryPoint,
} from "./systemMonitorMacos.ts";

export {
  buildCompleteHourPoints,
  buildHistoryChunks,
  buildLongHistoryChunks,
  buildMacosLaunchAgentPlist,
  compactBackfillFrames,
  compactConnectPayload,
  compactLongHistory,
  computeCpuUsage,
  computeMacosNet,
  parseDfVolumes,
  parseFramesLog,
  parseHardwarePorts,
  parseHistoryLog,
  parseIoregBattery,
  parseIoregDisk,
  parseIoregGpu,
  parseNetstat,
  parseNetstatInterfaces,
  parsePmsetBattery,
  parsePsGroups,
  parsePsTop,
  parseSwapUsage,
  parseSwVers,
  parseVmStat,
  parseVmStatDetail,
  type FrameLogEntry,
  type MacosCpuInfoLike,
  type MacosDiskTotals,
  type MacosHardwarePort,
  type MacosNetInterfaceRaw,
  type MacosNetTotals,
  type MacosVmStatDetail,
  type WireHistoryPoint,
};

export const SYSTEM_MONITOR_SCRIPT_VERSION = "7";
export const MOBILE_SYSTEM_MONITOR_PROBE_COMMAND = "@@SM-MOBILE-PROBE@@\n";
const SYSTEM_MONITOR_DEFAULT_INTERVAL_MS = 2_000;
const SYSTEM_MONITOR_DEFAULT_HISTORY = 90;
const SYSTEM_MONITOR_INSTALL_MARKER = "@@SM-INSTALL@@";
const SYSTEM_MONITOR_UNSUPPORTED_MARKER = "@@SM-UNSUPPORTED@@";

export type SystemMonitorOs = "windows" | "darwin" | "linux" | "android" | "ios" | "unknown";

export function isSystemMonitorSupportedOs(
  os: SystemMonitorOs,
): os is "windows" | "darwin" | "android" | "ios" {
  return os === "windows" || os === "darwin" || os === "android" || os === "ios";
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

/** Every process sharing one image name. `null` means the platform cannot report the value. */
export interface SystemMonitorProcessGroup extends SystemMonitorProcess {
  readonly count: number;
  /** PID of the group's busiest process. */
  readonly pid: number;
  readonly threads: number | null;
  readonly handles: number | null;
  /** Bytes per second. */
  readonly read: number | null;
  readonly write: number | null;
}

export interface SystemMonitorDisk {
  readonly id: string;
  readonly name: string;
  readonly kind: "ssd" | "hdd" | null;
  readonly bus: string | null;
  /** Names matching `disk.volumes[].name`. */
  readonly volumes: readonly string[];
  readonly size: number | null;
  readonly read: number;
  readonly write: number;
  readonly active: number;
  readonly latencyMs: number | null;
  readonly health: "good" | "warning" | "bad" | null;
}

export interface SystemMonitorAdapter {
  readonly id: string;
  readonly name: string;
  readonly kind: "wifi" | "ethernet" | "virtual" | "other";
  readonly linkMbps: number | null;
  readonly ipv4: string | null;
  readonly down: number;
  readonly up: number;
}

export interface SystemMonitorGpu {
  readonly name: string;
  readonly util: number | null;
  readonly memUtil: number | null;
  readonly memUsed: number | null;
  readonly memTotal: number | null;
  readonly temp: number | null;
  readonly power: number | null;
  readonly clockMhz: number | null;
  readonly powerLimit?: number | null;
  readonly driver?: string | null;
  /** Busiest first, e.g. 3D, Copy, Video Decode. */
  readonly engines?: readonly { readonly name: string; readonly util: number }[];
}

/** Optional fields are absent in frames from recorders before script version 6. */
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
    readonly sockets?: number | null;
    readonly baseMhz?: number | null;
    /** Cache sizes in bytes. */
    readonly l1?: number | null;
    readonly l2?: number | null;
    readonly l3?: number | null;
    readonly virtualization?: boolean | null;
    readonly memSpeed?: number | null;
    readonly memSlotsUsed?: number | null;
    readonly memSlots?: number | null;
  };
  readonly uptime: number;
  readonly processes: number;
  readonly threads?: number | null;
  readonly handles?: number | null;
  readonly cpu: {
    readonly total: number;
    readonly cores: readonly number[];
    readonly mhz: number;
    /** °C; absent in frames from recorders before script version 5. */
    readonly temp?: number | null;
    /** Percent of all CPU time spent in the kernel; part of `total`. */
    readonly kernel?: number | null;
  };
  /** Bytes. */
  readonly mem: {
    readonly used: number;
    readonly total: number;
    readonly available?: number | null;
    readonly cached?: number | null;
    readonly free?: number | null;
    readonly compressed?: number | null;
    readonly committed?: number | null;
    readonly commitLimit?: number | null;
    readonly pagedPool?: number | null;
    readonly nonPagedPool?: number | null;
    /** macOS only. */
    readonly wired?: number | null;
    readonly swapUsed?: number | null;
  };
  readonly disk: {
    readonly read: number;
    readonly write: number;
    readonly active: number;
    readonly volumes: readonly SystemMonitorVolume[];
    readonly disks?: readonly SystemMonitorDisk[];
  };
  readonly net: {
    readonly down: number;
    readonly up: number;
    readonly adapters?: readonly SystemMonitorAdapter[];
  };
  /** The primary GPU, always equal to `gpus[0]` when `gpus` is present. */
  readonly gpu: SystemMonitorGpu | null;
  readonly gpus?: readonly SystemMonitorGpu[];
  readonly battery: {
    readonly percent: number;
    readonly charging: boolean;
    readonly remainingSec?: number | null;
    /** Positive while charging, negative while discharging. */
    readonly watts?: number | null;
    /** Full-charge capacity as a percentage of the design capacity. */
    readonly health?: number | null;
    readonly cycles?: number | null;
  } | null;
  readonly top: readonly SystemMonitorProcess[];
  /** Only on live frames, never on backfilled ones. */
  readonly procs?: readonly SystemMonitorProcessGroup[];
  readonly sampleMs: number;
}

/** Averages over one bucket of the last 24 hours; `t` is the end of the bucket. */
export interface SystemMonitorHistoryPoint {
  readonly t: number;
  readonly cpu: number;
  /** Percent of total memory. */
  readonly mem: number;
  readonly gpu: number | null;
  readonly cpuTemp: number | null;
  readonly gpuTemp: number | null;
  readonly read: number;
  readonly write: number;
  readonly down: number;
  readonly up: number;
  /** Busiest process groups in the bucket. */
  readonly top: readonly SystemMonitorProcess[];
}

const WINDOWS_SYSTEM_MONITOR_SCRIPT = String.raw`param([string]$Mode = 'record')
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$intervalMs = __INTERVAL_MS__
$idleIntervalMs = 10000
$idleHbMs = 15000.0
$hbMaxAgeMs = 2592000000.0
$history = __HISTORY__
$histLogMax = 1440
$histLogTrim = 1584
$longHourMs = [int64]3600000
$longSixHourMs = [int64]21600000
$longDayMs = [int64]86400000
$long7dMs = [int64]604800000
$long31dMs = [int64]2678400000
$long184dMs = [int64]15897600000
$scriptVersion = '__VERSION__'
$dir = [IO.Path]::Combine($env:USERPROFILE, '.glasscode', 'system-monitor')
[IO.Directory]::CreateDirectory($dir) | Out-Null
$recPath = [IO.Path]::Combine($dir, 'recorder.ps1')
$verFile = [IO.Path]::Combine($dir, 'version')
$frmFile = [IO.Path]::Combine($dir, 'frames.log')
$latFile = [IO.Path]::Combine($dir, 'latest.b64')
$hstFile = [IO.Path]::Combine($dir, 'history.log')
$longFile = [IO.Path]::Combine($dir, 'history-long.log')
$pidFile = [IO.Path]::Combine($dir, 'recorder.pid')
$hbFile = [IO.Path]::Combine($dir, 'viewer.heartbeat')
$utf8 = New-Object Text.UTF8Encoding($false)
$nl = [string][char]10

function Write-Atomic($p, $t) {
  $tmp = "$p.$PID.tmp"
  [IO.File]::WriteAllText($tmp, $t, $utf8)
  for ($i = 0; $i -lt 4; $i++) {
    try {
      if ([IO.File]::Exists($p)) { [IO.File]::Replace($tmp, $p, [NullString]::Value, $true) } else { [IO.File]::Move($tmp, $p) }
      return
    } catch { Start-Sleep -Milliseconds 25 }
  }
  try { [IO.File]::Delete($p) } catch {}
  try { [IO.File]::Move($tmp, $p) } catch {}
}

function Write-AtomicSafe($p, $t) {
  $tmp = "$p.$PID.tmp"
  try {
    [IO.File]::WriteAllText($tmp, $t, $utf8)
    for ($i = 0; $i -lt 4; $i++) {
      try {
        if ([IO.File]::Exists($p)) { [IO.File]::Replace($tmp, $p, [NullString]::Value, $true) } else { [IO.File]::Move($tmp, $p) }
        return $true
      } catch { Start-Sleep -Milliseconds 25 }
    }
  } catch {}
  try { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } } catch {}
  return $false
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
  for ($i = 0; $i -lt $ls.Length - 1; $i++) { $list.Add($ls[$i].TrimEnd([char]13)) }
  return ,$list
}

function Touch-Hb { Write-Atomic $hbFile ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString()) }

function Get-HbAgeMs {
  if (-not [IO.File]::Exists($hbFile)) { return [double]0 }
  try { return [math]::Max([double]0, ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($hbFile)).TotalMilliseconds) } catch { return [double]0 }
}

function Get-TzOffsetMs {
  return [int64][TimeZoneInfo]::Local.GetUtcOffset([DateTimeOffset]::Now).TotalMilliseconds
}

function Get-LongBucketKey($t, $sizeMs, $tzOff) {
  return [int64][math]::Floor(([double]([int64]$t - 1 + [int64]$tzOff)) / [double]$sizeMs)
}

function Get-LongBucketEnd($key, $sizeMs, $tzOff) {
  return ([int64]$key + 1) * [int64]$sizeMs - [int64]$tzOff
}

function Register-Autostart {
  if ($env:GLASSCODE_MONITOR_NO_AUTOSTART -eq '1') { return }
  try {
    $vbsPath = [IO.Path]::Combine($dir, 'start.vbs')
    $crlf = [string][char]13 + [char]10
    $vbs = 'Set sh = CreateObject("WScript.Shell")' + $crlf + 'p = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.glasscode\system-monitor\recorder.ps1"' + $crlf + 'sh.Run "powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & p & """ -Mode record", 0, False' + $crlf
    if ((Read-Text $vbsPath) -ne $vbs) { Write-AtomicSafe $vbsPath $vbs | Out-Null }
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $runVal = 'wscript.exe //B //Nologo "' + $vbsPath + '"'
    $cur = $null
    try { $cur = (Get-ItemProperty -Path $runKey -Name 'GlassCodeSystemMonitor' -EA 0).GlassCodeSystemMonitor } catch {}
    if ("$cur" -ne $runVal) {
      if (-not (Test-Path $runKey)) { New-Item -Path $runKey -Force | Out-Null }
      Set-ItemProperty -Path $runKey -Name 'GlassCodeSystemMonitor' -Value $runVal -Type String
    }
  } catch {}
}

function Unregister-Autostart {
  if ($env:GLASSCODE_MONITOR_NO_AUTOSTART -eq '1') { return }
  try { Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'GlassCodeSystemMonitor' -EA 0 } catch {}
}

function Parse-FrameLine($l) {
  $s = "$l".Trim()
  $i = $s.IndexOf(' ')
  if ($i -le 0) { return $null }
  $t = [int64]0
  if (-not [int64]::TryParse($s.Substring(0, $i), [ref]$t) -or $t -le 0) { return $null }
  $b = $s.Substring($i + 1).Trim()
  if ($b.Length -lt 16 -or $b -notmatch '^[A-Za-z0-9+/=]+$') { return $null }
  return ,@($t, $b)
}

function Parse-Frames($lines) {
  $out = New-Object Collections.Generic.List[object]
  foreach ($l in $lines) {
    $e = Parse-FrameLine $l
    if ($null -ne $e) { $out.Add($e) }
  }
  return ,$out
}

function Encode-Json($f) {
  $j = $f | ConvertTo-Json -Compress -Depth 7
  return [regex]::Replace($j, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
}

function Encode-B64($f) {
  return [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes((Encode-Json $f)))
}

function Write-Frame($b64) {
  $w = [regex]::Replace($b64, '.{200}', '$0' + [Environment]::NewLine)
  [Console]::Out.WriteLine('@@SM:' + [Environment]::NewLine + $w + [Environment]::NewLine + ':MS@@')
  [Console]::Out.Flush()
}

function Frame-WireLen($b64) {
  return $b64.Length + [int][math]::Ceiling($b64.Length / 200.0) + 14
}

function Compact-Frame($b64, $stage) {
  try {
    $o = ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))) | ConvertFrom-Json
    $o.top = @()
    if ($o.PSObject.Properties['procs']) { $o.PSObject.Properties.Remove('procs') }
    if ($o.disk) {
      $o.disk.volumes = @()
      if ($stage -ge 2 -and $o.disk.PSObject.Properties['disks']) { $o.disk.PSObject.Properties.Remove('disks') }
    }
    if ($o.gpu -and $o.gpu.PSObject.Properties['engines']) { $o.gpu.PSObject.Properties.Remove('engines') }
    if ($o.PSObject.Properties['gpus']) {
      if ($stage -ge 2) { $o.PSObject.Properties.Remove('gpus') }
      else {
        $ga = @($o.gpus)
        foreach ($g in $ga) { if ($g -and $g.PSObject.Properties['engines']) { $g.PSObject.Properties.Remove('engines') } }
        $o.gpus = $ga
      }
    }
    if ($stage -ge 2) {
      if ($o.net -and $o.net.PSObject.Properties['adapters']) { $o.net.PSObject.Properties.Remove('adapters') }
      if ($o.static) {
        $o.static = [ordered]@{
          host = $o.static.host; os = $o.static.os; cpuName = $o.static.cpuName
          cores = $o.static.cores; threads = $o.static.threads; memTotal = $o.static.memTotal
        }
      }
    }
    if ($o.cpu -and $o.cpu.cores -isnot [Array]) { $o.cpu.cores = @($o.cpu.cores) }
    return Encode-B64 $o
  } catch { return $b64 }
}

function Parse-HistLines($lines) {
  $out = New-Object Collections.Generic.List[object]
  foreach ($l in $lines) {
    $s = "$l".Trim()
    if (-not $s) { continue }
    try {
      $p = $s | ConvertFrom-Json
      if ($p -and [int64]$p.t -gt 0) { $out.Add($p) }
    } catch {}
  }
  return ,$out
}

function Get-Prop($o, $k1, $k2) {
  if ($o -is [Collections.IDictionary]) {
    if ($o.Contains($k1)) { return $o[$k1] }
    if ($k2 -and $o.Contains($k2)) { return $o[$k2] }
    return $null
  }
  if ($o.PSObject.Properties[$k1]) { return $o.$k1 }
  if ($k2 -and $o.PSObject.Properties[$k2]) { return $o.$k2 }
  return $null
}

function Norm-HistPoint($p) {
  $tp = New-Object Collections.Generic.List[object]
  $rawVal = Get-Prop $p 'p' 'top'
  $rawP = if ($null -ne $rawVal) { @($rawVal) } else { @() }
  foreach ($x in $rawP) {
    if ($tp.Count -ge 3) { break }
    if ($x -is [Array] -and $x.Length -ge 3) {
      $nm = "$($x[0])"
      if ($nm.Length -gt 48) { $nm = $nm.Substring(0, 48) }
      $tp.Add([object[]]@($nm, [math]::Round([double]$x[1], 1), [int64]$x[2]))
    } elseif ($x -and ($null -ne (Get-Prop $x 'name' $null))) {
      $nm = "$(Get-Prop $x 'name' $null)"
      if ($nm.Length -gt 48) { $nm = $nm.Substring(0, 48) }
      $tp.Add([object[]]@($nm, [math]::Round([double](Get-Prop $x 'cpu' $null), 1), [int64](Get-Prop $x 'mem' $null)))
    }
  }
  $gv = Get-Prop $p 'g' 'gpu'
  $ctv = Get-Prop $p 'ct' 'cpuTemp'
  $gtv = Get-Prop $p 'gt' 'gpuTemp'
  return [ordered]@{
    t = [int64](Get-Prop $p 't' $null)
    c = [math]::Round([double](Get-Prop $p 'c' 'cpu'), 1)
    m = [math]::Round([double](Get-Prop $p 'm' 'mem'), 1)
    g = if ($null -ne $gv) { [math]::Round([double]$gv, 1) } else { $null }
    ct = if ($null -ne $ctv) { [math]::Round([double]$ctv, 1) } else { $null }
    gt = if ($null -ne $gtv) { [math]::Round([double]$gtv, 1) } else { $null }
    r = [int64](Get-Prop $p 'r' 'read')
    w = [int64](Get-Prop $p 'w' 'write')
    d = [int64](Get-Prop $p 'd' 'down')
    u = [int64](Get-Prop $p 'u' 'up')
    p = $tp.ToArray()
  }
}

function Avg-HistBucket($pts) {
  $n = [math]::Max(1, $pts.Count)
  $cs = 0.0; $ms = 0.0; $gs = 0.0; $gn = 0; $cts = 0.0; $ctn = 0; $gts = 0.0; $gtn = 0
  $rs = 0.0; $ws = 0.0; $ds = 0.0; $us = 0.0; $maxT = [int64]0
  $pm = @{}
  foreach ($pt in $pts) {
    $np = Norm-HistPoint $pt
    if ($np.t -gt $maxT) { $maxT = $np.t }
    $cs += $np.c; $ms += $np.m; $rs += $np.r; $ws += $np.w; $ds += $np.d; $us += $np.u
    if ($null -ne $np.g) { $gs += $np.g; $gn++ }
    if ($null -ne $np.ct) { $cts += $np.ct; $ctn++ }
    if ($null -ne $np.gt) { $gts += $np.gt; $gtn++ }
    foreach ($pr in $np.p) {
      $nm = "$($pr[0])"
      if (-not $nm) { continue }
      if (-not $pm.ContainsKey($nm)) { $pm[$nm] = @(0.0, 0.0, 0) }
      $a = $pm[$nm]
      $a[0] += [double]$pr[1]; $a[1] += [double]$pr[2]; $a[2] += 1
    }
  }
  $topList = New-Object Collections.Generic.List[object]
  foreach ($k in $pm.Keys) {
    $a = $pm[$k]
    $topList.Add([PSCustomObject]@{ n = $k; c = [math]::Round($a[0] / $n, 1); m = [int64][math]::Round($a[1] / [math]::Max(1, $a[2])) })
  }
  $topArr = New-Object Collections.Generic.List[object]
  foreach ($x in @($topList | Sort-Object -Property @{Expression='c';Descending=$true}, @{Expression='m';Descending=$true} | Select-Object -First 3)) {
    $topArr.Add([object[]]@($x.n, $x.c, $x.m))
  }
  return [ordered]@{
    t = $maxT; c = [math]::Round($cs / $n, 1); m = [math]::Round($ms / $n, 1)
    g = if ($gn -gt 0) { [math]::Round($gs / $gn, 1) } else { $null }
    ct = if ($ctn -gt 0) { [math]::Round($cts / $ctn, 1) } else { $null }
    gt = if ($gtn -gt 0) { [math]::Round($gts / $gtn, 1) } else { $null }
    r = [int64][math]::Round($rs / $n); w = [int64][math]::Round($ws / $n)
    d = [int64][math]::Round($ds / $n); u = [int64][math]::Round($us / $n)
    p = $topArr.ToArray()
  }
}

function Build-HistChunks($rawPts, $nowMs) {
  $chunks = New-Object Collections.Generic.List[string]
  if ($rawPts.Count -eq 0) { return ,$chunks }
  $cut24 = $nowMs - 86400000
  $cut60 = $nowMs - 3600000
  $sorted = @($rawPts | Where-Object { [int64]$_.t -ge $cut24 -and [int64]$_.t -le ($nowMs + 120000) } | Sort-Object { [int64]$_.t })
  if ($sorted.Count -eq 0) { return ,$chunks }
  $buckets = New-Object 'Collections.Generic.SortedDictionary[int64,object]'
  $recent = New-Object Collections.Generic.List[object]
  foreach ($pt in $sorted) {
    $t = [int64]$pt.t
    if ($t -gt $cut60) { $recent.Add((Norm-HistPoint $pt)) }
    else {
      $bk = [int64][math]::Floor(($t - 1) / 300000.0)
      if (-not $buckets.ContainsKey($bk)) { $buckets[$bk] = New-Object Collections.Generic.List[object] }
      $buckets[$bk].Add($pt)
    }
  }
  $all = New-Object Collections.Generic.List[object]
  foreach ($kv in $buckets.GetEnumerator()) { $all.Add((Avg-HistBucket $kv.Value)) }
  foreach ($pt in $recent) { $all.Add($pt) }
  # 60 points stay under 24 KB encoded at typical process-name lengths.
  for ($i = 0; $i -lt $all.Count; $i += 60) {
    $part = $all.GetRange($i, [math]::Min(60, $all.Count - $i)).ToArray()
    $chunks.Add((Encode-B64 ([ordered]@{ k = 'history'; points = $part })))
  }
  return ,$chunks
}

function Build-CompleteHourPoints($minPts, $lastLongT, $nowMs, $tzOff) {
  $byHour = New-Object 'Collections.Generic.SortedDictionary[int64,object]'
  $rem = New-Object Collections.Generic.List[object]
  foreach ($pt in $minPts) {
    $t = [int64]$pt.t
    if ($t -le $lastLongT) { continue }
    $hk = Get-LongBucketKey $t $longHourMs $tzOff
    $end = Get-LongBucketEnd $hk $longHourMs $tzOff
    if ($end -le $nowMs -and $end -gt $lastLongT) {
      if (-not $byHour.ContainsKey($hk)) { $byHour[$hk] = New-Object Collections.Generic.List[object] }
      $byHour[$hk].Add($pt)
    } elseif ($end -gt $nowMs) {
      $rem.Add($pt)
    }
  }
  $flushed = New-Object Collections.Generic.List[object]
  $nextLast = [int64]$lastLongT
  foreach ($kv in $byHour.GetEnumerator()) {
    $end = Get-LongBucketEnd $kv.Key $longHourMs $tzOff
    $avg = Avg-HistBucket $kv.Value
    $avg['t'] = $end
    $flushed.Add($avg)
    if ($end -gt $nextLast) { $nextLast = $end }
  }
  $remSorted = New-Object Collections.Generic.List[object]
  foreach ($rp in @($rem | Sort-Object { [int64]$_.t })) { $remSorted.Add($rp) }
  return @{ flushed = $flushed; remaining = $remSorted; lastLongT = $nextLast }
}

function Compact-LongHist($pts, $nowMs, $tzOff) {
  $cut184 = [int64]$nowMs - $long184dMs
  $cut31 = [int64]$nowMs - $long31dMs
  $cut7 = [int64]$nowMs - $long7dMs
  $changed = $false
  $kept = New-Object Collections.Generic.List[object]
  $prevT = [int64]-1
  $wasSorted = $true
  foreach ($pt in $pts) {
    $t = [int64]$pt.t
    if ($t -lt $cut184) { $changed = $true; continue }
    if ($t -lt $prevT) { $wasSorted = $false }
    $prevT = $t
    $kept.Add($pt)
  }
  if (-not $wasSorted) {
    $sorted = New-Object Collections.Generic.List[object]
    foreach ($sp in @($kept | Sort-Object { [int64]$_.t })) { $sorted.Add($sp) }
    $kept = $sorted
    $changed = $true
  }
  $dayB = New-Object 'Collections.Generic.SortedDictionary[int64,object]'
  $sixB = New-Object 'Collections.Generic.SortedDictionary[int64,object]'
  $hrPts = New-Object Collections.Generic.List[object]
  foreach ($pt in $kept) {
    $t = [int64]$pt.t
    $dk = Get-LongBucketKey $t $longDayMs $tzOff
    $dayEnd = Get-LongBucketEnd $dk $longDayMs $tzOff
    if ($dayEnd -lt $cut31) {
      if (-not $dayB.ContainsKey($dk)) { $dayB[$dk] = @{ end = $dayEnd; pts = (New-Object Collections.Generic.List[object]) } }
      $dayB[$dk].pts.Add($pt)
      continue
    }
    $sk = Get-LongBucketKey $t $longSixHourMs $tzOff
    $sixEnd = Get-LongBucketEnd $sk $longSixHourMs $tzOff
    if ($sixEnd -lt $cut7) {
      if (-not $sixB.ContainsKey($sk)) { $sixB[$sk] = @{ end = $sixEnd; pts = (New-Object Collections.Generic.List[object]) } }
      $sixB[$sk].pts.Add($pt)
      continue
    }
    $hrPts.Add($pt)
  }
  $out = New-Object Collections.Generic.List[object]
  foreach ($kv in $dayB.GetEnumerator()) {
    $e = $kv.Value
    if ($e.pts.Count -eq 1 -and [int64]$e.pts[0].t -eq $e.end) {
      $out.Add($e.pts[0])
    } else {
      $avg = Avg-HistBucket $e.pts
      $avg['t'] = $e.end
      $out.Add($avg)
      $changed = $true
    }
  }
  foreach ($kv in $sixB.GetEnumerator()) {
    $e = $kv.Value
    if ($e.pts.Count -eq 1 -and [int64]$e.pts[0].t -eq $e.end) {
      $out.Add($e.pts[0])
    } else {
      $avg = Avg-HistBucket $e.pts
      $avg['t'] = $e.end
      $out.Add($avg)
      $changed = $true
    }
  }
  foreach ($hp in $hrPts) { $out.Add($hp) }
  return @{ points = $out; changed = $changed }
}

function Build-LongHistChunks($longPts, $first24hT, $nowMs) {
  $chunks = New-Object Collections.Generic.List[string]
  if ($longPts.Count -eq 0) { return ,$chunks }
  $cut184 = [int64]$nowMs - $long184dMs
  $maxT = [int64]$nowMs + 120000
  $filtered = @($longPts | Where-Object {
    $t = [int64]$_.t
    $t -ge $cut184 -and $t -le $maxT -and ($null -eq $first24hT -or $t -lt [int64]$first24hT)
  } | Sort-Object { [int64]$_.t })
  if ($filtered.Count -eq 0) { return ,$chunks }
  $norm = New-Object Collections.Generic.List[object]
  foreach ($fp in $filtered) { $norm.Add((Norm-HistPoint $fp)) }
  for ($i = 0; $i -lt $norm.Count; $i += 60) {
    $part = $norm.GetRange($i, [math]::Min(60, $norm.Count - $i)).ToArray()
    $chunks.Add((Encode-B64 ([ordered]@{ k = 'history'; points = $part })))
  }
  return ,$chunks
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
  $lastHistT = [int64]0
  $lastHistLen = [int64]0
  $init = Parse-Frames (Read-Lines $frmFile)
  $lat = Parse-FrameLine (Read-Text $latFile)
  if ($null -ne $lat) {
    if ($init.Count -gt 0 -and $init[$init.Count - 1][0] -eq $lat[0]) { $init[$init.Count - 1] = $lat }
    elseif ($init.Count -eq 0 -or $lat[0] -gt $init[$init.Count - 1][0]) { $init.Add($lat) }
  }
  # Newest frame first: preparing a day of history takes over a second.
  if ($init.Count -gt 0) { Write-Frame $init[$init.Count - 1][1] }
  $rawHist = Parse-HistLines (Read-Lines $hstFile)
  if ([IO.File]::Exists($hstFile)) { try { $lastHistLen = (New-Object IO.FileInfo($hstFile)).Length } catch {} }
  $viewNowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $cut24View = $viewNowMs - 86400000
  $first24hT = $null
  foreach ($hp in $rawHist) {
    $hpt = [int64]$hp.t
    if ($hpt -gt $lastHistT) { $lastHistT = $hpt }
    if ($hpt -ge $cut24View -and $hpt -le ($viewNowMs + 120000) -and ($null -eq $first24hT -or $hpt -lt $first24hT)) { $first24hT = $hpt }
  }
  $histChunks = Build-HistChunks $rawHist $viewNowMs
  $histWire = 0
  foreach ($hc in $histChunks) { $histWire += Frame-WireLen $hc }
  $liveBudget = [math]::Max(24000, 195000 - $histWire)
  $liveOut = New-Object Collections.Generic.List[string]
  if ($init.Count -gt 0) {
    $tot = 0; foreach ($e in $init) { $tot += Frame-WireLen $e[1] }
    if ($tot -le $liveBudget -or $init.Count -le 1) {
      foreach ($e in $init) { $liveOut.Add($e[1]) }
    } else {
      $s1 = New-Object Collections.Generic.List[string]; $b1 = 0
      for ($i = 0; $i -lt $init.Count; $i++) {
        $f = if ($i -lt ($init.Count - 1)) { Compact-Frame $init[$i][1] 1 } else { $init[$i][1] }
        $s1.Add($f); $b1 += Frame-WireLen $f
      }
      if ($b1 -le $liveBudget) { $liveOut = $s1 }
      else {
        $s2 = New-Object Collections.Generic.List[string]; $b2 = 0
        for ($i = 0; $i -lt $init.Count; $i++) {
          $f = if ($i -lt ($init.Count - 1)) { Compact-Frame $init[$i][1] 2 } else { $init[$i][1] }
          $s2.Add($f); $b2 += Frame-WireLen $f
        }
        $liveOut = $s2
        while ($b2 -gt $liveBudget -and $liveOut.Count -gt 2) {
          $nx = New-Object Collections.Generic.List[string]; $b2 = 0
          for ($i = 0; $i -lt $liveOut.Count; $i++) {
            if ($i -eq ($liveOut.Count - 1) -or ($i % 2) -eq 0) { $nx.Add($liveOut[$i]); $b2 += Frame-WireLen $liveOut[$i] }
          }
          if ($nx.Count -eq $liveOut.Count) { break }
          $liveOut = $nx
        }
      }
    }
    foreach ($b64 in $liveOut) { Write-Frame $b64 }
    $lastT = $init[$init.Count - 1][0]
  }
  foreach ($hc in $histChunks) { Write-Frame $hc }
  $longChunks = Build-LongHistChunks (Parse-HistLines (Read-Lines $longFile)) $first24hT $viewNowMs
  foreach ($lc in $longChunks) { Write-Frame $lc }
  $vc = [Diagnostics.Stopwatch]::StartNew()
  $lhb = $vc.ElapsedMilliseconds; $lf = $vc.ElapsedMilliseconds
  while ($true) {
    Start-Sleep -Milliseconds ($(if ($lastT -eq 0) { 350 } else { 1000 }))
    $nm = $vc.ElapsedMilliseconds
    if (($nm - $lhb) -ge 4000) { Touch-Hb; $lhb = $nm }
    $curLat = Parse-FrameLine (Read-Text $latFile)
    if ($null -ne $curLat -and $curLat[0] -gt $lastT) {
      Write-Frame $curLat[1]; $lastT = $curLat[0]; $lf = $nm
    }
    if ([IO.File]::Exists($hstFile)) {
      try {
        $hl = (New-Object IO.FileInfo($hstFile)).Length
        if ($hl -ne $lastHistLen) {
          $lastHistLen = $hl
          $hls = Read-Lines $hstFile
          $tail = [math]::Min(10, $hls.Count)
          $pts = Parse-HistLines $hls.GetRange($hls.Count - $tail, $tail)
          $newer = New-Object Collections.Generic.List[object]
          foreach ($hp in $pts) {
            if ([int64]$hp.t -gt $lastHistT) { $newer.Add((Norm-HistPoint $hp)); $lastHistT = [int64]$hp.t }
          }
          if ($newer.Count -gt 0) { Write-Frame (Encode-B64 ([ordered]@{ k = 'history'; points = $newer.ToArray() })) }
        }
      } catch {}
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
  if ([IO.File]::Exists($hbFile)) {
    if ((Get-HbAgeMs) -gt $hbMaxAgeMs) { Unregister-Autostart; return }
  } else {
    Touch-Hb
  }
  Register-Autostart

  function Invoke-LongCompaction($nowMs) {
    $rawL = Parse-HistLines (Read-Lines $longFile)
    $res = Compact-LongHist $rawL $nowMs (Get-TzOffsetMs)
    if ($res.changed) {
      $lines = New-Object Collections.Generic.List[string]
      foreach ($p in $res.points) { $lines.Add((Encode-Json (Norm-HistPoint $p))) }
      $body = if ($lines.Count -gt 0) { [string]::Join($nl, $lines) + $nl } else { '' }
      Write-AtomicSafe $longFile $body | Out-Null
    }
    return ,$res.points
  }

  $ring = New-Object Collections.Generic.List[string]
  foreach ($e in (Parse-Frames (Read-Lines $frmFile))) { $ring.Add("$($e[0]) $($e[1])") }
  while ($ring.Count -gt $history) { $ring.RemoveAt(0) }
  $startNowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $initLong = Invoke-LongCompaction $startNowMs
  $lastLongT = if ($initLong.Count -gt 0) { [int64]$initLong[$initLong.Count - 1].t } else { [int64]0 }
  $initHist = Parse-HistLines (Read-Lines $hstFile)
  $histLines = $initHist.Count
  $pendingMin = New-Object Collections.Generic.List[object]
  foreach ($hp in @($initHist | Where-Object { [int64]$_.t -gt $lastLongT } | Sort-Object { [int64]$_.t })) { $pendingMin.Add($hp) }
  if ($pendingMin.Count -gt 0) {
    $startTz = Get-TzOffsetMs
    if ((Get-LongBucketEnd (Get-LongBucketKey ([int64]$pendingMin[0].t) $longHourMs $startTz) $longHourMs $startTz) -le $startNowMs) {
      $bf = Build-CompleteHourPoints $pendingMin $lastLongT $startNowMs $startTz
      if ($bf.flushed.Count -gt 0) {
        try {
          $fl = New-Object Collections.Generic.List[string]
          foreach ($fp in $bf.flushed) { $fl.Add((Encode-Json $fp)) }
          [IO.File]::AppendAllText($longFile, [string]::Join($nl, $fl) + $nl, $utf8)
          $lastLongT = [int64]$bf.lastLongT
          $pendingMin = $bf.remaining
        } catch {}
      } else { $pendingMin = $bf.remaining }
    }
  }
  $lastCompDate = [DateTime]::Now.Date

  Add-Type -AssemblyName Microsoft.VisualBasic, System.Windows.Forms
  Add-Type -TypeDefinition @'
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

public static class SmMon {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int l, out int r);
  [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhOpenQueryW(IntPtr ds, IntPtr ud, out IntPtr q);
  [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhAddEnglishCounterW(IntPtr q, string path, IntPtr ud, out IntPtr c);
  [DllImport("pdh.dll")] static extern uint PdhCollectQueryData(IntPtr q);
  [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhGetFormattedCounterArrayW(IntPtr c, uint fmt, ref uint sz, ref uint cnt, IntPtr buf);
  [DllImport("pdh.dll")] static extern uint PdhGetFormattedCounterValue(IntPtr c, uint fmt, out uint type, out PDH_VAL val);
  [DllImport("pdh.dll")] static extern uint PdhCloseQuery(IntPtr q);

  [StructLayout(LayoutKind.Sequential)] struct PDH_VAL { public uint CStatus; public double Dbl; }
  [StructLayout(LayoutKind.Sequential)] struct PDH_ITEM { public IntPtr Name; public PDH_VAL Val; }
  [StructLayout(LayoutKind.Sequential)] struct PERF_INFO {
    public uint cb;
    public IntPtr CommitTotal, CommitLimit, CommitPeak, PhysicalTotal, PhysicalAvailable, SystemCache, KernelTotal, KernelPaged, KernelNonpaged, PageSize;
    public uint HandleCount, ProcessCount, ThreadCount;
  }
  [StructLayout(LayoutKind.Sequential)] struct MEM_STAT {
    public uint dwLength, dwMemoryLoad;
    public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual;
  }
  [StructLayout(LayoutKind.Sequential)] struct BATT_STATE {
    public byte AcOnLine, BatteryPresent, Charging, Discharging, s1, s2, s3, Tag;
    public uint MaxCapacity, RemainingCapacity;
    public int Rate;
    public uint EstimatedTime, DefaultAlert1, DefaultAlert2;
  }
  [DllImport("psapi.dll", SetLastError = true)] static extern bool GetPerformanceInfo(out PERF_INFO p, uint sz);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GlobalMemoryStatusEx(ref MEM_STAT m);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool MoveFileExW(string src, string dst, uint flags);
  [DllImport("powrprof.dll")] static extern int CallNtPowerInformation(int lvl, IntPtr inp, uint inLen, out BATT_STATE outp, uint outLen);
  static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

  public static void WriteAtomic(string p, string content) {
    string tmp = p + "." + System.Diagnostics.Process.GetCurrentProcess().Id + ".tmp";
    System.IO.File.WriteAllText(tmp, content, Utf8NoBom);
    for (int i = 0; i < 4; i++) {
      if (MoveFileExW(tmp, p, 1)) return;
      System.Threading.Thread.Sleep(15);
    }
    try { System.IO.File.Delete(p); } catch {}
    try { System.IO.File.Move(tmp, p); } catch {}
  }

  public static string QuerySmi(string smiPath) {
    try {
      var psi = new System.Diagnostics.ProcessStartInfo(smiPath, "--query-gpu=name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw,power.limit,clocks.gr,driver_version --format=csv,noheader,nounits");
      psi.UseShellExecute = false; psi.RedirectStandardOutput = true; psi.CreateNoWindow = true;
      using (var pr = System.Diagnostics.Process.Start(psi)) {
        string line = pr.StandardOutput.ReadLine();
        pr.WaitForExit(2000);
        return line;
      }
    } catch { return null; }
  }

  const uint FMT_DBL = 0x00000200;
  const uint FMT_NOCAP = 0x00008000;
  const uint PDH_MORE_DATA = 0x800007D2;

  static IntPtr hQuery = IntPtr.Zero;
  static IntPtr hCpuTot, hCpuKrn, hCpuFrq, hCpuPrf;
  static IntPtr hDkR, hDkW, hDkI, hDkL;
  static IntPtr hGpuE, hGpuD, hGpuS, hTz, hMemFree;
  static bool tzHi = true;
  static HashSet<int> knownCoreKeys = new HashSet<int>();
  static IntPtr pBuf = IntPtr.Zero;
  static uint pBufSz = 0;

  class PRec {
    public string Name; public long CTime; public long Cpu; public long Read; public long Write;
  }
  class PGrp {
    public string Name; public int Count; public long Pid; public double BestCpu; public long BestMem;
    public double Cpu; public long Mem; public int Threads; public int Handles; public long Read; public long Write;
  }
  static Dictionary<long, PRec> prevP = new Dictionary<long, PRec>();
  static Dictionary<string, long[]> prevNet = new Dictionary<string, long[]>(StringComparer.OrdinalIgnoreCase);
  static Dictionary<string, string> netKindCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
  static Dictionary<string, string> netIpCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
  static int netIpTick = 0;
  static readonly Regex rxVirt = new Regex("vEthernet|Tailscale|WSL|WireGuard|ZeroTier|OpenVPN|TAP|Virtual|Bluetooth|Hyper-V|Wintun|VMware|VirtualBox|Loopback|Pseudo|VPN", RegexOptions.IgnoreCase | RegexOptions.Compiled);
  static readonly Regex rxWifi = new Regex("Wi-Fi|Wireless|802\\.11|WLAN", RegexOptions.IgnoreCase | RegexOptions.Compiled);
  static IntPtr ntBuf = IntPtr.Zero;
  static int ntLen = 524288;

  static void WriteJson(StringBuilder sb, object v) {
    if (v == null) { sb.Append("null"); return; }
    if (v is bool) { sb.Append((bool)v ? "true" : "false"); return; }
    if (v is int || v is long || v is uint || v is ulong || v is short || v is byte) {
      sb.Append(Convert.ToString(v, CultureInfo.InvariantCulture)); return;
    }
    if (v is double || v is float || v is decimal) {
      double d = Convert.ToDouble(v, CultureInfo.InvariantCulture);
      if (double.IsNaN(d) || double.IsInfinity(d)) sb.Append("null");
      else sb.Append(d.ToString("G15", CultureInfo.InvariantCulture));
      return;
    }
    string s = v as string;
    if (s != null) {
      sb.Append('"');
      for (int i = 0; i < s.Length; i++) {
        char c = s[i];
        if (c == '"') sb.Append("\\\"");
        else if (c == '\\') sb.Append("\\\\");
        else if (c == '\b') sb.Append("\\b");
        else if (c == '\f') sb.Append("\\f");
        else if (c == '\n') sb.Append("\\n");
        else if (c == '\r') sb.Append("\\r");
        else if (c == '\t') sb.Append("\\t");
        else if (c < 0x20 || c > 0x7F) sb.AppendFormat(CultureInfo.InvariantCulture, "\\u{0:x4}", (int)c);
        else sb.Append(c);
      }
      sb.Append('"');
      return;
    }
    var dict = v as IDictionary;
    if (dict != null) {
      sb.Append('{');
      bool first = true;
      foreach (DictionaryEntry de in dict) {
        if (!first) sb.Append(',');
        first = false;
        WriteJson(sb, Convert.ToString(de.Key, CultureInfo.InvariantCulture));
        sb.Append(':');
        WriteJson(sb, de.Value);
      }
      sb.Append('}');
      return;
    }
    var en = v as IEnumerable;
    if (en != null) {
      sb.Append('[');
      bool first = true;
      foreach (object item in en) {
        if (!first) sb.Append(',');
        first = false;
        WriteJson(sb, item);
      }
      sb.Append(']');
      return;
    }
    WriteJson(sb, v.ToString());
  }

  public static string ToJson(object obj) {
    var sb = new StringBuilder(2048);
    WriteJson(sb, obj);
    return sb.ToString();
  }

  public static string ToB64(object obj) {
    return Convert.ToBase64String(Encoding.ASCII.GetBytes(ToJson(obj)));
  }

  public static object[] SampleNet(double ems, bool initOnly) {
    var next = new Dictionary<string, long[]>(StringComparer.OrdinalIgnoreCase);
    var rows = new List<Tuple<int, long, Dictionary<string, object>, bool>>();
    long physDn = 0, physUp = 0, allDn = 0, allUp = 0;
    bool hasPhys = false;
    bool refreshIp = (!initOnly && (netIpTick % 10) == 0);
    if (!initOnly) netIpTick++;
    foreach (var n in NetworkInterface.GetAllNetworkInterfaces()) {
      if (n.OperationalStatus != OperationalStatus.Up || n.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
      string nm = n.Name ?? "";
      string knd;
      if (!netKindCache.TryGetValue(n.Id, out knd)) {
        string ds = n.Description ?? "";
        knd = "other";
        if (n.NetworkInterfaceType == NetworkInterfaceType.Tunnel || (int)n.NetworkInterfaceType == 53 || rxVirt.IsMatch(nm) || rxVirt.IsMatch(ds)) knd = "virtual";
        else if (n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 || rxWifi.IsMatch(ds)) knd = "wifi";
        else if (n.NetworkInterfaceType == NetworkInterfaceType.Ethernet || n.NetworkInterfaceType == NetworkInterfaceType.GigabitEthernet || n.NetworkInterfaceType == NetworkInterfaceType.FastEthernetT || n.NetworkInterfaceType == NetworkInterfaceType.FastEthernetFx) knd = "ethernet";
        netKindCache[n.Id] = knd;
      }
      var st = n.GetIPStatistics();
      long rx = st.BytesReceived, tx = st.BytesSent;
      next[n.Id] = new long[] { rx, tx };
      if (initOnly) continue;
      long dn = 0, up = 0;
      long[] pv;
      if (prevNet.TryGetValue(n.Id, out pv)) {
        if (rx >= pv[0]) dn = (long)Math.Round(1000.0 * (rx - pv[0]) / ems);
        if (tx >= pv[1]) up = (long)Math.Round(1000.0 * (tx - pv[1]) / ems);
      }
      string ip;
      if (refreshIp || !netIpCache.TryGetValue(n.Id, out ip)) {
        ip = null;
        try {
          foreach (var ua in n.GetIPProperties().UnicastAddresses) {
            if (ua.Address.AddressFamily == AddressFamily.InterNetwork) {
              string s = ua.Address.ToString();
              if (ip == null || ip.StartsWith("169.254.", StringComparison.Ordinal)) ip = s;
            }
          }
        } catch {}
        netIpCache[n.Id] = ip;
      }
      object sp = (n.Speed > 0 && n.Speed < 10000000000000L) ? (object)(int)Math.Round(n.Speed / 1000000.0) : null;
      bool isPhys = (knd == "wifi" || knd == "ethernet");
      if (isPhys) { hasPhys = true; physDn += dn; physUp += up; }
      allDn += dn; allUp += up;
      bool moved = (rx + tx) > 0 || (dn + up) > 0;
      if (knd == "virtual" && !moved) continue;
      int rank = isPhys ? 0 : (knd == "other" ? 1 : 2);
      var m = new Dictionary<string, object>(7);
      m["id"] = n.Id; m["name"] = nm; m["kind"] = knd; m["linkMbps"] = sp; m["ipv4"] = ip; m["down"] = dn; m["up"] = up;
      rows.Add(Tuple.Create(rank, dn + up, m, isPhys));
    }
    prevNet = next;
    if (initOnly) return new object[] { 0L, 0L, new object[0] };
    rows.Sort((a, b) => {
      int d = a.Item1.CompareTo(b.Item1); if (d != 0) return d;
      d = b.Item2.CompareTo(a.Item2); if (d != 0) return d;
      return string.Compare((string)a.Item3["name"], (string)b.Item3["name"], StringComparison.OrdinalIgnoreCase);
    });
    int cnt = Math.Min(6, rows.Count);
    var adp = new object[cnt];
    for (int i = 0; i < cnt; i++) adp[i] = rows[i].Item3;
    return new object[] { hasPhys ? physDn : allDn, hasPhys ? physUp : allUp, adp };
  }

  static IntPtr TryAdd(string path) {
    IntPtr h;
    return PdhAddEnglishCounterW(hQuery, path, IntPtr.Zero, out h) == 0 ? h : IntPtr.Zero;
  }

  public static bool InitPdh() {
    if (hQuery != IntPtr.Zero) return true;
    if (PdhOpenQueryW(IntPtr.Zero, IntPtr.Zero, out hQuery) != 0) { hQuery = IntPtr.Zero; return false; }
    hCpuTot = TryAdd("\\Processor Information(*)\\% Processor Time");
    if (hCpuTot == IntPtr.Zero) hCpuTot = TryAdd("\\Processor Information(*)\\% Processor Utility");
    hCpuKrn = TryAdd("\\Processor Information(*)\\% Privileged Time");
    hCpuFrq = TryAdd("\\Processor Information(*)\\Processor Frequency");
    hCpuPrf = TryAdd("\\Processor Information(*)\\% Processor Performance");
    hDkR = TryAdd("\\PhysicalDisk(*)\\Disk Read Bytes/sec");
    hDkW = TryAdd("\\PhysicalDisk(*)\\Disk Write Bytes/sec");
    hDkI = TryAdd("\\PhysicalDisk(*)\\% Idle Time");
    hDkL = TryAdd("\\PhysicalDisk(*)\\Avg. Disk sec/Transfer");
    hGpuE = TryAdd("\\GPU Engine(*)\\Utilization Percentage");
    hGpuD = TryAdd("\\GPU Adapter Memory(*)\\Dedicated Usage");
    hGpuS = TryAdd("\\GPU Adapter Memory(*)\\Shared Usage");
    hTz = TryAdd("\\Thermal Zone Information(*)\\High Precision Temperature");
    tzHi = true;
    if (hTz == IntPtr.Zero) { hTz = TryAdd("\\Thermal Zone Information(*)\\Temperature"); tzHi = false; }
    hMemFree = TryAdd("\\Memory\\Free & Zero Page List Bytes");
    PdhCollectQueryData(hQuery);
    return true;
  }

  public static void ClosePdh() {
    if (hQuery != IntPtr.Zero) { PdhCloseQuery(hQuery); hQuery = IntPtr.Zero; }
    if (pBuf != IntPtr.Zero) { Marshal.FreeHGlobal(pBuf); pBuf = IntPtr.Zero; pBufSz = 0; }
    if (ntBuf != IntPtr.Zero) { Marshal.FreeHGlobal(ntBuf); ntBuf = IntPtr.Zero; }
  }

  static List<KeyValuePair<string, double>> ReadArr(IntPtr h, uint fmt) {
    var list = new List<KeyValuePair<string, double>>();
    if (h == IntPtr.Zero) return list;
    uint sz = 0, cnt = 0;
    uint st = PdhGetFormattedCounterArrayW(h, fmt, ref sz, ref cnt, IntPtr.Zero);
    if (st != PDH_MORE_DATA || sz == 0 || cnt == 0) return list;
    if (sz > pBufSz) {
      if (pBuf != IntPtr.Zero) Marshal.FreeHGlobal(pBuf);
      pBufSz = Math.Max(sz + 4096, pBufSz * 2);
      pBuf = Marshal.AllocHGlobal((int)pBufSz);
    }
    st = PdhGetFormattedCounterArrayW(h, fmt, ref sz, ref cnt, pBuf);
    if (st != 0) return list;
    int stride = Marshal.SizeOf(typeof(PDH_ITEM));
    int valOff = Marshal.OffsetOf(typeof(PDH_ITEM), "Val").ToInt32();
    int dblOff = valOff + Marshal.OffsetOf(typeof(PDH_VAL), "Dbl").ToInt32();
    for (int i = 0; i < (int)cnt; i++) {
      IntPtr it = new IntPtr(pBuf.ToInt64() + (long)i * stride);
      uint cst = (uint)Marshal.ReadInt32(it, valOff);
      if (cst != 0 && cst != 1) continue;
      IntPtr np = Marshal.ReadIntPtr(it, 0);
      if (np == IntPtr.Zero) continue;
      string nm = Marshal.PtrToStringUni(np);
      double v = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(it, dblOff));
      if (double.IsNaN(v) || double.IsInfinity(v)) continue;
      list.Add(new KeyValuePair<string, double>(nm, v));
    }
    return list;
  }

  static bool TryParseLuid(string s, out long luid) {
    luid = 0;
    int ix = s.IndexOf("luid_0x", StringComparison.OrdinalIgnoreCase);
    if (ix < 0) return false;
    int hiStart = ix + 7;
    int sep = s.IndexOf("_0x", hiStart, StringComparison.OrdinalIgnoreCase);
    if (sep < 0) return false;
    int loStart = sep + 3;
    int loEnd = s.IndexOf('_', loStart);
    if (loEnd < 0) loEnd = s.Length;
    uint hi, lo;
    if (!uint.TryParse(s.Substring(hiStart, sep - hiStart), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out hi)) return false;
    if (!uint.TryParse(s.Substring(loStart, loEnd - loStart), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out lo)) return false;
    luid = ((long)hi << 32) | (long)lo;
    return true;
  }

  static string CleanEngName(string raw) {
    string s = raw.Replace('_', ' ').Trim();
    string lo = s.ToLowerInvariant();
    if (lo == "3d") return "3D";
    if (lo == "copy") return "Copy";
    if (lo == "videodecode" || lo == "video decode") return "Video Decode";
    if (lo == "videoencode" || lo == "video encode") return "Video Encode";
    if (lo == "videoprocessing" || lo == "video processing" || lo == "video processor") return "Video Processing";
    if (lo == "videocodec" || lo == "video codec" || lo == "video codec engine") return "Video Codec";
    if (lo.StartsWith("video jpeg")) return "Video JPEG";
    if (lo.StartsWith("compute")) return "Compute";
    if (lo.StartsWith("security")) return "Security";
    if (lo.StartsWith("overlay")) return "Overlay";
    if (lo == "vr") return "VR";
    int sp = s.LastIndexOf(' ');
    if (sp > 0) {
      int dummy;
      if (int.TryParse(s.Substring(sp + 1), out dummy)) s = s.Substring(0, sp).Trim();
    }
    var parts = s.Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
    for (int i = 0; i < parts.Length; i++) {
      string p = parts[i];
      if (p.Length > 0) parts[i] = char.ToUpperInvariant(p[0]) + (p.Length > 1 ? p.Substring(1) : "");
    }
    return parts.Length > 0 ? string.Join(" ", parts) : "Other";
  }

  public static Dictionary<string, object> CollectPdh() {
    var res = new Dictionary<string, object>();
    if (hQuery == IntPtr.Zero) return res;
    PdhCollectQueryData(hQuery);

    var coresMap = new SortedDictionary<int, int>();
    foreach (int ck in knownCoreKeys) coresMap[ck] = 0;
    double totCpu = -1;
    foreach (var kv in ReadArr(hCpuTot, FMT_DBL)) {
      double v = Math.Max(0.0, Math.Min(100.0, kv.Value));
      if (kv.Key == "_Total") totCpu = v;
      else {
        int cm = kv.Key.IndexOf(',');
        int g, c;
        if (cm > 0 && int.TryParse(kv.Key.Substring(0, cm), out g) && int.TryParse(kv.Key.Substring(cm + 1), out c)) {
          int ck = g * 10000 + c;
          knownCoreKeys.Add(ck);
          coresMap[ck] = (int)Math.Round(v);
        }
      }
    }
    var cores = new int[coresMap.Count];
    int ci = 0, csum = 0;
    foreach (int v in coresMap.Values) { cores[ci++] = v; csum += v; }
    int cpuTot = cores.Length > 0 ? (int)Math.Round((double)csum / cores.Length) : (totCpu >= 0 ? (int)Math.Round(totCpu) : 0);
    res["cpuCores"] = cores;
    res["cpuTotal"] = cpuTot;

    object krnOut = null;
    foreach (var kv in ReadArr(hCpuKrn, FMT_DBL)) {
      if (kv.Key == "_Total") {
        double k = Math.Max(0.0, Math.Min(cpuTot, kv.Value));
        krnOut = Math.Round(k, 1);
        break;
      }
    }
    res["cpuKernel"] = krnOut;

    double frq = 0, prf = 100;
    foreach (var kv in ReadArr(hCpuFrq, FMT_DBL)) { if (kv.Key == "_Total") { frq = kv.Value; break; } }
    foreach (var kv in ReadArr(hCpuPrf, FMT_DBL | FMT_NOCAP)) { if (kv.Key == "_Total") { prf = kv.Value; break; } }
    res["cpuMhz"] = frq > 0 ? (int)Math.Round(frq * prf / 100.0) : 0;

    object tzOut = null;
    double maxTz = -1;
    foreach (var kv in ReadArr(hTz, FMT_DBL)) {
      double k = tzHi ? kv.Value / 10.0 : kv.Value;
      double c = Math.Round(k - 273.15, 1);
      if (c > 0 && c < 150 && c > maxTz) { maxTz = c; tzOut = c; }
    }
    res["cpuTemp"] = tzOut;

    object freeOut = null;
    if (hMemFree != IntPtr.Zero) {
      uint tp; PDH_VAL val;
      if (PdhGetFormattedCounterValue(hMemFree, FMT_DBL, out tp, out val) == 0 && (val.CStatus == 0 || val.CStatus == 1) && val.Dbl >= 0) {
        freeOut = (long)Math.Round(val.Dbl);
      }
    }
    res["memFree"] = freeOut;

    var dkMap = new SortedDictionary<string, double[]>(StringComparer.OrdinalIgnoreCase);
    Action<string, int, double> setDk = (k, idx, v) => {
      double[] a;
      if (!dkMap.TryGetValue(k, out a)) { a = new double[] { 0, 0, 100, -1 }; dkMap[k] = a; }
      a[idx] = v;
    };
    foreach (var kv in ReadArr(hDkR, FMT_DBL)) setDk(kv.Key, 0, Math.Max(0, kv.Value));
    foreach (var kv in ReadArr(hDkW, FMT_DBL)) setDk(kv.Key, 1, Math.Max(0, kv.Value));
    foreach (var kv in ReadArr(hDkI, FMT_DBL)) setDk(kv.Key, 2, Math.Max(0, Math.Min(100, kv.Value)));
    foreach (var kv in ReadArr(hDkL, FMT_DBL)) setDk(kv.Key, 3, Math.Max(0, kv.Value * 1000.0));
    res["disks"] = dkMap;

    var gMem = new Dictionary<long, long[]>();
    foreach (var kv in ReadArr(hGpuD, FMT_DBL)) {
      long luid;
      if (!TryParseLuid(kv.Key, out luid)) continue;
      long[] a;
      if (!gMem.TryGetValue(luid, out a)) { a = new long[2]; gMem[luid] = a; }
      a[0] = (long)Math.Max(0, kv.Value);
    }
    foreach (var kv in ReadArr(hGpuS, FMT_DBL)) {
      long luid;
      if (!TryParseLuid(kv.Key, out luid)) continue;
      long[] a;
      if (!gMem.TryGetValue(luid, out a)) { a = new long[2]; gMem[luid] = a; }
      a[1] = (long)Math.Max(0, kv.Value);
    }
    res["gpuMem"] = gMem;

    var engPerSlot = new Dictionary<string, double>();
    var engSlotLuid = new Dictionary<string, long>();
    var engSlotName = new Dictionary<string, string>();
    var gEngRaw = new Dictionary<long, Dictionary<string, double>>();
    foreach (var kv in ReadArr(hGpuE, FMT_DBL)) {
      long luid;
      if (!TryParseLuid(kv.Key, out luid)) continue;
      int ti = kv.Key.IndexOf("_engtype_", StringComparison.OrdinalIgnoreCase);
      if (ti < 0) continue;
      string hName = CleanEngName(kv.Key.Substring(ti + 9));
      Dictionary<string, double> em;
      if (!gEngRaw.TryGetValue(luid, out em)) { em = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase); gEngRaw[luid] = em; }
      if (!em.ContainsKey(hName)) em[hName] = 0.0;
      if (kv.Value <= 0.0) continue;
      int ei = kv.Key.IndexOf("_eng_", StringComparison.OrdinalIgnoreCase);
      if (ei < 0 || ti <= ei) continue;
      string engId = kv.Key.Substring(ei + 5, ti - ei - 5);
      string slotKey = luid.ToString(CultureInfo.InvariantCulture) + ":" + engId + ":" + hName;
      double cur;
      engPerSlot.TryGetValue(slotKey, out cur);
      engPerSlot[slotKey] = cur + kv.Value;
      engSlotLuid[slotKey] = luid;
      engSlotName[slotKey] = hName;
    }
    foreach (var kv in engPerSlot) {
      long luid = engSlotLuid[kv.Key];
      string hName = engSlotName[kv.Key];
      double pct = Math.Round(Math.Min(100.0, kv.Value), 1);
      var em = gEngRaw[luid];
      double prevV;
      if (!em.TryGetValue(hName, out prevV) || pct > prevV) em[hName] = pct;
    }
    var gEngSorted = new Dictionary<long, object[]>();
    var gEngMax = new Dictionary<long, double>();
    foreach (var kv in gEngRaw) {
      var list = new List<KeyValuePair<string, double>>(kv.Value);
      list.Sort((a, b) => { int d = b.Value.CompareTo(a.Value); return d != 0 ? d : string.Compare(a.Key, b.Key, StringComparison.OrdinalIgnoreCase); });
      int n = Math.Min(6, list.Count);
      var arr = new object[n];
      for (int i = 0; i < n; i++) {
        var m = new Dictionary<string, object>(2);
        m["name"] = list[i].Key; m["util"] = list[i].Value;
        arr[i] = m;
      }
      gEngSorted[kv.Key] = arr;
      if (n > 0) gEngMax[kv.Key] = list[0].Value;
    }
    res["gpuEng"] = gEngSorted;
    res["gpuMax"] = gEngMax;
    return res;
  }

  public static long[] SampleMem() {
    var ms = new MEM_STAT();
    ms.dwLength = (uint)Marshal.SizeOf(typeof(MEM_STAT));
    bool okM = GlobalMemoryStatusEx(ref ms);
    PERF_INFO pi;
    pi.cb = (uint)Marshal.SizeOf(typeof(PERF_INFO));
    bool okP = GetPerformanceInfo(out pi, pi.cb);
    long ps = okP ? pi.PageSize.ToInt64() : 4096;
    long tot = okM ? (long)ms.ullTotalPhys : (okP ? pi.PhysicalTotal.ToInt64() * ps : 0);
    long avl = okM ? (long)ms.ullAvailPhys : (okP ? pi.PhysicalAvailable.ToInt64() * ps : 0);
    long used = Math.Max(0, tot - avl);
    return new long[] {
      tot, avl, used,
      okP ? pi.SystemCache.ToInt64() * ps : -1,
      okP ? pi.CommitTotal.ToInt64() * ps : -1,
      okP ? pi.CommitLimit.ToInt64() * ps : -1,
      okP ? pi.KernelPaged.ToInt64() * ps : -1,
      okP ? pi.KernelNonpaged.ToInt64() * ps : -1,
      okP ? (long)pi.ThreadCount : -1,
      okP ? (long)pi.HandleCount : -1,
      okP ? (long)pi.ProcessCount : -1
    };
  }

  public static int[] SampleBattery() {
    BATT_STATE s;
    if (CallNtPowerInformation(5, IntPtr.Zero, 0, out s, (uint)Marshal.SizeOf(typeof(BATT_STATE))) != 0) return null;
    return new int[] {
      s.BatteryPresent, s.AcOnLine, s.Charging, s.Discharging,
      s.Rate, (s.EstimatedTime == uint.MaxValue ? -1 : (int)s.EstimatedTime),
      (int)s.MaxCapacity, (int)s.RemainingCapacity
    };
  }

  public static object[] SampleProcs(double ems, int th) {
    if (IntPtr.Size != 8) return new object[] { 0, 0, 0, -1L, new object[0], new object[0] };
    if (ntBuf == IntPtr.Zero) ntBuf = Marshal.AllocHGlobal(ntLen);
    int ret;
    while (true) {
      int st = NtQuerySystemInformation(5, ntBuf, ntLen, out ret);
      if (st == 0) break;
      if ((uint)st == 0xC0000004) {
        Marshal.FreeHGlobal(ntBuf);
        ntLen = Math.Max(ntLen * 2, ret + 65536);
        ntBuf = Marshal.AllocHGlobal(ntLen);
      } else return new object[] { 0, 0, 0, -1L, new object[0], new object[0] };
    }
    var raw = new List<Tuple<string, long, long, double, long, long, Tuple<int, int, long, long>>>(512);
    var nextP = new Dictionary<long, PRec>(512);
    int cnt = 0, totTh = 0, totH = 0;
    long compWs = -1;
    bool anyPriv = false;
    long off = 0;
    while (true) {
      IntPtr p = new IntPtr(ntBuf.ToInt64() + off);
      int nxt = Marshal.ReadInt32(p, 0);
      int nth = Marshal.ReadInt32(p, 4);
      long wsPriv = Marshal.ReadInt64(p, 8);
      long ctime = Marshal.ReadInt64(p, 32);
      long cpu = Marshal.ReadInt64(p, 40) + Marshal.ReadInt64(p, 48);
      short nl = Marshal.ReadInt16(p, 56);
      IntPtr np = Marshal.ReadIntPtr(p, 64);
      long pid = Marshal.ReadIntPtr(p, 80).ToInt64();
      int hcnt = Marshal.ReadInt32(p, 96);
      long ws = Marshal.ReadIntPtr(p, 144).ToInt64();
      long rB = Marshal.ReadInt64(p, 232);
      long wB = Marshal.ReadInt64(p, 240);
      string nm = (nl > 0 && np != IntPtr.Zero) ? Marshal.PtrToStringUni(np, nl / 2) : "Idle";
      if (nm.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) nm = nm.Substring(0, nm.Length - 4);
      cnt++; totTh += nth; totH += hcnt;
      if (nm.Equals("Memory Compression", StringComparison.OrdinalIgnoreCase)) compWs = ws;
      nextP[pid] = new PRec { Name = nm, CTime = ctime, Cpu = cpu, Read = rB, Write = wB };
      if (pid != 0 && !nm.Equals("Idle", StringComparison.OrdinalIgnoreCase)) {
        if (wsPriv > 0) anyPriv = true;
        PRec o;
        double cpuPct = 0;
        long rRate = 0, wRate = 0;
        if (prevP.TryGetValue(pid, out o) && o.Name.Equals(nm, StringComparison.OrdinalIgnoreCase) && o.CTime == ctime) {
          if (cpu >= o.Cpu) cpuPct = Math.Min(100.0, 100.0 * ((cpu - o.Cpu) / 10000.0) / ems / th);
          if (rB >= o.Read) rRate = (long)Math.Round(1000.0 * (rB - o.Read) / ems);
          if (wB >= o.Write) wRate = (long)Math.Round(1000.0 * (wB - o.Write) / ems);
        }
        raw.Add(Tuple.Create(nm, pid, wsPriv, cpuPct, ws, ctime, Tuple.Create(nth, hcnt, rRate, wRate)));
      }
      if (nxt == 0) break;
      off += nxt;
    }
    prevP = nextP;

    var groups = new Dictionary<string, PGrp>(StringComparer.OrdinalIgnoreCase);
    for (int i = 0; i < raw.Count; i++) {
      var r = raw[i];
      long mem = anyPriv ? Math.Max(0, r.Item3) : Math.Max(0, r.Item5);
      PGrp g;
      if (!groups.TryGetValue(r.Item1, out g)) {
        g = new PGrp { Name = r.Item1, Pid = r.Item2, BestCpu = -1, BestMem = -1 };
        groups[r.Item1] = g;
      }
      g.Count++;
      g.Cpu += r.Item4;
      g.Mem += mem;
      g.Threads += r.Item7.Item1;
      g.Handles += r.Item7.Item2;
      g.Read += r.Item7.Item3;
      g.Write += r.Item7.Item4;
      if (r.Item4 > g.BestCpu || (r.Item4 == g.BestCpu && mem > g.BestMem)) {
        g.BestCpu = r.Item4; g.BestMem = mem; g.Pid = r.Item2;
      }
    }

    var all = new List<PGrp>(groups.Values);
    for (int i = 0; i < all.Count; i++) all[i].Cpu = Math.Min(100.0, Math.Round(all[i].Cpu, 1));

    var byCpu = new List<PGrp>(all);
    byCpu.Sort((a, b) => { int d = b.Cpu.CompareTo(a.Cpu); return d != 0 ? d : b.Mem.CompareTo(a.Mem); });
    var byMem = new List<PGrp>(all);
    byMem.Sort((a, b) => { int d = b.Mem.CompareTo(a.Mem); return d != 0 ? d : b.Cpu.CompareTo(a.Cpu); });
    var byIo = new List<PGrp>(all);
    byIo.Sort((a, b) => { int d = (b.Read + b.Write).CompareTo(a.Read + a.Write); return d != 0 ? d : b.Cpu.CompareTo(a.Cpu); });

    var chosen = new Dictionary<string, PGrp>(StringComparer.OrdinalIgnoreCase);
    for (int i = 0; i < Math.Min(25, byCpu.Count); i++) chosen[byCpu[i].Name] = byCpu[i];
    for (int i = 0; i < Math.Min(25, byMem.Count); i++) chosen[byMem[i].Name] = byMem[i];
    for (int i = 0; i < Math.Min(10, byIo.Count); i++) chosen[byIo[i].Name] = byIo[i];
    if (chosen.Count > 48) {
      chosen.Clear();
      for (int i = 0; i < Math.Min(10, byIo.Count) && chosen.Count < 10; i++) chosen[byIo[i].Name] = byIo[i];
      for (int i = 0; i < 25 && chosen.Count < 48; i++) {
        if (i < byCpu.Count && !chosen.ContainsKey(byCpu[i].Name)) chosen[byCpu[i].Name] = byCpu[i];
        if (chosen.Count >= 48) break;
        if (i < byMem.Count && !chosen.ContainsKey(byMem[i].Name)) chosen[byMem[i].Name] = byMem[i];
      }
    }
    var procsList = new List<PGrp>(chosen.Values);
    procsList.Sort((a, b) => {
      int d = b.Cpu.CompareTo(a.Cpu); if (d != 0) return d;
      d = b.Mem.CompareTo(a.Mem); if (d != 0) return d;
      return (b.Read + b.Write).CompareTo(a.Read + a.Write);
    });

    int topN = Math.Min(8, byCpu.Count);
    var topArr = new object[topN];
    for (int i = 0; i < topN; i++) {
      var g = byCpu[i];
      var m = new Dictionary<string, object>(3);
      m["name"] = g.Name; m["cpu"] = g.Cpu; m["mem"] = g.Mem;
      topArr[i] = m;
    }
    var procsArr = new object[procsList.Count];
    for (int i = 0; i < procsList.Count; i++) {
      var g = procsList[i];
      var m = new Dictionary<string, object>(9);
      m["name"] = g.Name; m["cpu"] = g.Cpu; m["mem"] = g.Mem;
      m["count"] = g.Count; m["pid"] = g.Pid;
      m["threads"] = g.Threads; m["handles"] = g.Handles;
      m["read"] = g.Read; m["write"] = g.Write;
      procsArr[i] = m;
    }
    return new object[] { cnt, totTh, totH, compWs, topArr, procsArr };
  }
}
'@

  $comp = New-Object Microsoft.VisualBasic.Devices.ComputerInfo
  $cim = New-CimSession
  $cpus = @(Get-CimInstance -CimSession $cim Win32_Processor)
  $ci0 = $cpus[0]
  $coresSum = 0; $thSum = 0
  foreach ($c in $cpus) { $coresSum += [int]$c.NumberOfCores; $thSum += [int]$c.NumberOfLogicalProcessors }
  $th = [math]::Max(1, $thSum)
  $boot = (Get-CimInstance -CimSession $cim Win32_OperatingSystem).LastBootUpTime
  $l1 = [int64]0; $l2 = [int64]0; $l3 = [int64]0
  foreach ($cm in @(Get-CimInstance -CimSession $cim Win32_CacheMemory)) {
    $kb = if ($cm.InstalledSize -gt 0) { [int64]$cm.InstalledSize } else { [int64]$cm.MaxCacheSize }
    if ($cm.Level -eq 3) { $l1 += $kb * 1024 }
    elseif ($cm.Level -eq 4) { $l2 += $kb * 1024 }
    elseif ($cm.Level -eq 5) { $l3 += $kb * 1024 }
  }
  if ($l2 -eq 0 -and $ci0.L2CacheSize -gt 0) { $l2 = [int64]$ci0.L2CacheSize * 1024 * $cpus.Count }
  if ($l3 -eq 0 -and $ci0.L3CacheSize -gt 0) { $l3 = [int64]$ci0.L3CacheSize * 1024 * $cpus.Count }
  $mSticks = @(Get-CimInstance -CimSession $cim Win32_PhysicalMemory)
  $mSpeed = $null
  foreach ($ms in $mSticks) {
    $sp = if ($ms.ConfiguredClockSpeed -gt 0) { [int]$ms.ConfiguredClockSpeed } elseif ($ms.Speed -gt 0) { [int]$ms.Speed } else { 0 }
    if ($sp -gt 0 -and ($null -eq $mSpeed -or $sp -gt $mSpeed)) { $mSpeed = $sp }
  }
  $mSlots = 0
  foreach ($ma in @(Get-CimInstance -CimSession $cim Win32_PhysicalMemoryArray)) { $mSlots += [int]$ma.MemoryDevices }
  $st = [ordered]@{
    host = $env:COMPUTERNAME
    os = "$($comp.OSFullName) $([Environment]::OSVersion.Version)".Trim()
    cpuName = "$($ci0.Name)".Trim()
    cores = [math]::Max(1, $coresSum)
    threads = $th
    memTotal = [int64]$comp.TotalPhysicalMemory
    sockets = [math]::Max(1, $cpus.Count)
    baseMhz = if ($ci0.MaxClockSpeed -gt 0) { [int]$ci0.MaxClockSpeed } else { $null }
    l1 = if ($l1 -gt 0) { $l1 } else { $null }
    l2 = if ($l2 -gt 0) { $l2 } else { $null }
    l3 = if ($l3 -gt 0) { $l3 } else { $null }
    virtualization = if ($null -ne $ci0.VirtualizationFirmwareEnabled) { [bool]$ci0.VirtualizationFirmwareEnabled } else { $null }
    memSpeed = $mSpeed
    memSlotsUsed = if ($mSticks.Count -gt 0) { $mSticks.Count } else { $null }
    memSlots = if ($mSlots -gt 0) { $mSlots } else { $null }
  }

  $busNames = @{ 1='SCSI'; 2='ATAPI'; 3='ATA'; 4='1394'; 5='SSA'; 6='Fibre'; 7='USB'; 8='RAID'; 9='iSCSI'; 10='SAS'; 11='SATA'; 12='SD'; 13='MMC'; 14='Virtual'; 15='File Backed'; 16='Storage Spaces'; 17='NVMe'; 18='SCM' }
  $diskMeta = @{}
  foreach ($pd in @(Get-CimInstance -CimSession $cim -Namespace root\Microsoft\Windows\Storage MSFT_PhysicalDisk)) {
    $id = "$($pd.DeviceId)"
    $knd = if ($pd.MediaType -eq 4 -or $pd.MediaType -eq 5) { 'ssd' } elseif ($pd.MediaType -eq 3) { 'hdd' } else { $null }
    $hlth = if ($pd.HealthStatus -eq 0) { 'good' } elseif ($pd.HealthStatus -eq 1) { 'warning' } elseif ($pd.HealthStatus -eq 2) { 'bad' } else { $null }
    $diskMeta[$id] = @{
      name = if ($pd.FriendlyName) { "$($pd.FriendlyName)".Trim() } else { "Disk $id" }
      kind = $knd
      bus = if ($busNames.ContainsKey([int]$pd.BusType)) { $busNames[[int]$pd.BusType] } else { $null }
      size = if ($pd.Size -gt 0) { [int64]$pd.Size } else { $null }
      health = $hlth
    }
  }

  function Decode-DrvVer($v) {
    if ($null -eq $v) { return $null }
    try {
      $u = [uint64]$v
      if ($u -eq 0) { return $null }
      $a = ($u -shr 48) -band 0xFFFF; $b = ($u -shr 32) -band 0xFFFF; $c = ($u -shr 16) -band 0xFFFF; $d = $u -band 0xFFFF
      return "$a.$b.$c.$d"
    } catch { return $null }
  }

  $dxAll = New-Object Collections.Generic.List[object]
  foreach ($k in @(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\DirectX' -EA 0)) {
    $p = Get-ItemProperty $k.PSPath -EA 0
    if (-not $p -or -not $p.Description) { continue }
    $desc = "$($p.Description)".Trim()
    $vid = if ($null -ne $p.VendorId) { [int]$p.VendorId } else { 0 }
    $at = if ($null -ne $p.AdapterType) { [int]$p.AdapterType } else { 0 }
    if ($vid -eq 5140 -or ($at -band 4) -ne 0 -or $desc -match 'Basic Render|Software') { continue }
    $luid = [int64]$p.AdapterLuid
    $ded = if ($null -ne $p.DedicatedVideoMemory) { [int64]$p.DedicatedVideoMemory } else { [int64]0 }
    $dxAll.Add(@{
      luid = $luid; name = $desc; vid = $vid; did = [int]$p.DeviceId
      ded = $ded; drv = Decode-DrvVer $p.DriverVersion; isNv = ($vid -eq 4318 -or $desc -match 'NVIDIA')
      lastSeen = if ($null -ne $p.LastSeen) { [int64]$p.LastSeen } else { [int64]0 }
      at = $at
    })
  }

  $battHealth = $null; $battCycles = $null
  $hasBatt = ([Windows.Forms.SystemInformation]::PowerStatus.BatteryChargeStatus -ne 'NoSystemBattery')
  if ($hasBatt) {
    $bfc = @(Get-CimInstance -CimSession $cim -Namespace root\wmi BatteryFullChargedCapacity)[0]
    $bsd = @(Get-CimInstance -CimSession $cim -Namespace root\wmi BatteryStaticData)[0]
    if ($bfc -and $bsd -and $bfc.FullChargedCapacity -gt 0 -and $bsd.DesignedCapacity -gt 0) {
      $battHealth = [math]::Round(100.0 * [double]$bfc.FullChargedCapacity / [double]$bsd.DesignedCapacity, 1)
    }
    $bcc = @(Get-CimInstance -CimSession $cim -Namespace root\wmi BatteryCycleCount)[0]
    if ($bcc -and [int]$bcc.CycleCount -gt 0) { $battCycles = [int]$bcc.CycleCount }
  } else {
    try { Remove-CimSession $cim } catch {}
    $cim = $null
  }

  $smi = (Get-Command nvidia-smi -ErrorAction SilentlyContinue).Source
  $inv = [Globalization.CultureInfo]::InvariantCulture
  function To-Num($v) { $d = 0.0; if ([double]::TryParse("$v", 167, $inv, [ref]$d)) { $d } else { $null } }

  function Get-Vols {
    $vs = New-Object Collections.Generic.List[object]
    foreach ($d in [IO.DriveInfo]::GetDrives()) {
      if ($d.DriveType -eq 'Fixed' -and $d.IsReady) {
        $vs.Add([ordered]@{ name = $d.Name.TrimEnd('\'); label = "$($d.VolumeLabel)"; size = [int64]$d.TotalSize; free = [int64]$d.TotalFreeSpace })
      }
    }
    return ,$vs
  }

  [SmMon]::InitPdh() | Out-Null
  $clk = [Diagnostics.Stopwatch]::StartNew()
  [SmMon]::SampleNet(1, $true) | Out-Null
  $lTick = $clk.ElapsedMilliseconds; $lPTick = $lTick
  [SmMon]::SampleProcs(1, $th) | Out-Null
  Start-Sleep -Milliseconds ([math]::Min(400, $intervalMs))

  $initPdh = [SmMon]::CollectPdh()
  $liveLuids = New-Object 'Collections.Generic.HashSet[long]'
  if ($initPdh.ContainsKey('gpuMem')) { foreach ($k in $initPdh['gpuMem'].Keys) { $liveLuids.Add([int64]$k) | Out-Null } }
  if ($initPdh.ContainsKey('gpuEng')) { foreach ($k in $initPdh['gpuEng'].Keys) { $liveLuids.Add([int64]$k) | Out-Null } }

  $gpuMeta = New-Object Collections.Generic.List[object]
  $seenDx = @{}
  foreach ($g in $dxAll) {
    if ($liveLuids.Count -gt 0 -and -not $liveLuids.Contains($g.luid)) { continue }
    $gpuMeta.Add($g)
  }
  if ($gpuMeta.Count -eq 0 -and $dxAll.Count -gt 0) {
    foreach ($g in ($dxAll | Sort-Object @{Expression={$_.at -band 1};Descending=$true}, @{Expression={$_.lastSeen};Descending=$true})) {
      $dk = "$($g.vid):$($g.did):$($g.name)"
      if (-not $seenDx.ContainsKey($dk)) { $seenDx[$dk] = $true; $gpuMeta.Add($g) }
    }
  }
  $gpuOrder = @($gpuMeta | Sort-Object @{Expression={if($_.isNv){0}else{1}}}, @{Expression={$_.ded};Descending=$true}, @{Expression={$_.name}}, @{Expression={$_.luid}})

  $vols = Get-Vols; $pCnt = 0; $pTh = $null; $pH = $null; $top = @(); $procs = @(); $compWs = $null
  $nvData = $null; $battWatts = $null; $ti = 0; $apd = $history
  $lastSmiMs = [int64]-1; $lastBattMs = [int64]-1; $lastVolsMs = [int64]-1; $wasIdle = $false
  $bKeyCur = [int64]-1
  $bAcc = $null

  function New-Bucket($k) {
    return @{ key=$k; n=0; cpu=0.0; mem=0.0; gpu=0.0; gpuN=0; ct=0.0; ctN=0; gt=0.0; gtN=0; r=0.0; w=0.0; d=0.0; u=0.0; pn=0; procs=@{} }
  }
  function Add-Bucket($b, $cTot, $mPct, $gUtil, $cTmp, $gTmp, $dkR, $dkW, $nD, $nU, $topArr) {
    $b.n++
    $b.cpu += $cTot; $b.mem += $mPct
    if ($null -ne $gUtil) { $b.gpu += $gUtil; $b.gpuN++ }
    if ($null -ne $cTmp) { $b.ct += $cTmp; $b.ctN++ }
    if ($null -ne $gTmp) { $b.gt += $gTmp; $b.gtN++ }
    $b.r += $dkR; $b.w += $dkW; $b.d += $nD; $b.u += $nU
    if ($topArr -and $topArr.Count -gt 0) {
      $b.pn++
      foreach ($tp in $topArr) {
        $nm = "$($tp['name'])"
        if (-not $b.procs.ContainsKey($nm)) { $b.procs[$nm] = @(0.0, 0.0, 0) }
        $a = $b.procs[$nm]
        $a[0] += [double]$tp['cpu']; $a[1] += [double]$tp['mem']; $a[2] += 1
      }
    }
  }
  function End-Bucket($b) {
    $n = [math]::Max(1, $b.n); $pn = [math]::Max(1, $b.pn)
    $tl = New-Object Collections.Generic.List[object]
    foreach ($k in $b.procs.Keys) {
      $a = $b.procs[$k]
      $nm = if ($k.Length -gt 48) { $k.Substring(0, 48) } else { $k }
      $tl.Add([PSCustomObject]@{ n = $nm; c = [math]::Round($a[0] / $pn, 1); m = [int64][math]::Round($a[1] / [math]::Max(1, $a[2])) })
    }
    $top3 = New-Object Collections.Generic.List[object]
    foreach ($x in @($tl | Sort-Object -Property @{Expression='c';Descending=$true}, @{Expression='m';Descending=$true} | Select-Object -First 3)) {
      $top3.Add([object[]]@($x.n, $x.c, $x.m))
    }
    return [ordered]@{
      t = ($b.key + 1) * 60000
      c = [math]::Round($b.cpu / $n, 1)
      m = [math]::Round($b.mem / $n, 1)
      g = if ($b.gpuN -gt 0) { [math]::Round($b.gpu / $b.gpuN, 1) } else { $null }
      ct = if ($b.ctN -gt 0) { [math]::Round($b.ct / $b.ctN, 1) } else { $null }
      gt = if ($b.gtN -gt 0) { [math]::Round($b.gt / $b.gtN, 1) } else { $null }
      r = [int64][math]::Round($b.r / $n)
      w = [int64][math]::Round($b.w / $n)
      d = [int64][math]::Round($b.d / $n)
      u = [int64][math]::Round($b.u / $n)
      p = $top3.ToArray()
    }
  }

  $verMtime = [int64]0
  while ($true) {
    if ([IO.File]::Exists($verFile)) {
      $vm = [IO.File]::GetLastWriteTimeUtc($verFile).Ticks
      if ($vm -ne $verMtime) {
        $verMtime = $vm
        $iv = (Read-Text $verFile).Trim()
        if ($iv -and $iv -ne $scriptVersion) { break }
      }
    }
    $hbExists = [IO.File]::Exists($hbFile)
    $hbAge = if ($hbExists) { Get-HbAgeMs } else { [double]0 }
    if ($hbExists -and $hbAge -gt $hbMaxAgeMs) { Unregister-Autostart; break }
    $isIdle = ($hbExists -and $hbAge -gt $idleHbMs)
    if ($wasIdle -and -not $isIdle) { $ti = 0 }
    $wasIdle = $isIdle

    $t0 = $clk.ElapsedMilliseconds
    $pdh = [SmMon]::CollectPdh()
    $memA = [SmMon]::SampleMem()
    $now = $clk.ElapsedMilliseconds
    $ems = [math]::Max(1, $now - $lTick)
    $pw = [Windows.Forms.SystemInformation]::PowerStatus
    $onAc = (-not $hasBatt) -or ("$($pw.PowerLineStatus)" -eq 'Online')

    $includeProcs = if ($isIdle) { $true } else { (($ti % 2) -eq 0) }
    if ($includeProcs) {
      $pr = [SmMon]::SampleProcs([math]::Max(1, $now - $lPTick), $th)
      $pCnt = [int]$pr[0]; $pTh = [int]$pr[1]; $pH = [int]$pr[2]
      $compWs = if ([int64]$pr[3] -ge 0) { [int64]$pr[3] } else { $null }
      $top = $pr[4]; $procs = $pr[5]; $lPTick = $now
    }
    $doVols = if ($isIdle) { $lastVolsMs -lt 0 -or ($now - $lastVolsMs) -ge 60000 } else { (($ti % 5) -eq 0) }
    if ($doVols) { $vols = Get-Vols; $lastVolsMs = $now }
    if ($smi) {
      $doSmi = if ($isIdle) { $onAc -and ($lastSmiMs -lt 0 -or ($now - $lastSmiMs) -ge 60000) } else { (($ti % 2) -eq 0) }
      if ($doSmi) {
        $ln = [SmMon]::QuerySmi($smi)
        $lastSmiMs = $now
        if ($ln) {
          $p = $ln -split ',\s*'
          $mu = To-Num $p[3]; $mt = To-Num $p[4]
          $dv = if ($p.Length -gt 9 -and $p[9] -and $p[9] -notmatch 'N/A') { $p[9].Trim() } else { $null }
          $nvData = @{
            name = $p[0].Trim(); util = To-Num $p[1]; memUtil = To-Num $p[2]
            memUsed = if ($null -ne $mu) { [int64]($mu * 1MB) } else { $null }
            memTotal = if ($null -ne $mt) { [int64]($mt * 1MB) } else { $null }
            temp = To-Num $p[5]; power = To-Num $p[6]; powerLimit = To-Num $p[7]
            clockMhz = To-Num $p[8]; driver = $dv
          }
        } else { $nvData = $null }
      } elseif ($isIdle) {
        $nvData = $null
      }
    }
    $doBatt = $hasBatt -and $(if ($isIdle) { $lastBattMs -lt 0 -or ($now - $lastBattMs) -ge 60000 } else { (($ti % 5) -eq 0) })
    if ($doBatt) {
      $bw = $null
      if ($cim) {
        $bs = @(Get-CimInstance -CimSession $cim -Namespace root\wmi BatteryStatus)[0]
        if ($bs) {
          if ($bs.Charging -and [double]$bs.ChargeRate -gt 0) { $bw = [math]::Round([double]$bs.ChargeRate / 1000.0, 1) }
          elseif ($bs.Discharging -and [double]$bs.DischargeRate -gt 0) { $bw = -[math]::Round([double]$bs.DischargeRate / 1000.0, 1) }
          elseif ($bs.PowerOnline -and -not $bs.Charging -and -not $bs.Discharging) { $bw = 0.0 }
        }
      }
      if ($null -eq $bw) {
        $bi = [SmMon]::SampleBattery()
        if ($bi -and $bi[0] -ne 0 -and $bi[4] -ne [int]::MinValue) { $bw = [math]::Round($bi[4] / 1000.0, 1) }
      }
      $battWatts = $bw
      $lastBattMs = $now
    }
    $ti++

    $dkMap = $pdh['disks']
    $dkR = [int64]0; $dkW = [int64]0; $dkAct = 0
    $disksList = New-Object Collections.Generic.List[object]
    if ($dkMap) {
      if ($dkMap.ContainsKey('_Total')) {
        $tt = $dkMap['_Total']
        $dkR = [int64][math]::Round($tt[0]); $dkW = [int64][math]::Round($tt[1])
        $dkAct = [int][math]::Max(0, [math]::Min(100, [math]::Round(100.0 - $tt[2])))
      }
      foreach ($kv in $dkMap.GetEnumerator()) {
        if ($kv.Key -eq '_Total') { continue }
        $parts = $kv.Key.Trim().Split(' ', [StringSplitOptions]::RemoveEmptyEntries)
        if ($parts.Length -eq 0) { continue }
        $did = $parts[0]
        $dvols = New-Object Collections.Generic.List[string]
        for ($vi = 1; $vi -lt $parts.Length; $vi++) { $dvols.Add($parts[$vi].ToUpperInvariant()) }
        $dm = $diskMeta[$did]
        $vals = $kv.Value
        $disksList.Add([ordered]@{
          id = $did
          name = if ($dm) { $dm.name } else { "Disk $did" }
          kind = if ($dm) { $dm.kind } else { $null }
          bus = if ($dm) { $dm.bus } else { $null }
          volumes = $dvols.ToArray()
          size = if ($dm) { $dm.size } else { $null }
          read = [int64][math]::Round($vals[0])
          write = [int64][math]::Round($vals[1])
          active = [int][math]::Max(0, [math]::Min(100, [math]::Round(100.0 - $vals[2])))
          latencyMs = if ($vals[3] -ge 0) { [math]::Round($vals[3], 2) } else { $null }
          health = if ($dm) { $dm.health } else { $null }
        })
      }
    }
    $disksArr = $disksList.ToArray()

    $netRes = [SmMon]::SampleNet($ems, $false)
    $netDown = [int64]$netRes[0]; $netUp = [int64]$netRes[1]; $adpArr = $netRes[2]

    $gMem = $pdh['gpuMem']; $gEng = $pdh['gpuEng']; $gMax = $pdh['gpuMax']
    $gpusFull = New-Object Collections.Generic.List[object]
    $gpusSlim = New-Object Collections.Generic.List[object]
    $nvUsed = $false
    foreach ($gm in $gpuOrder) {
      $engArr = if ($gEng -and $gEng.ContainsKey($gm.luid)) { $gEng[$gm.luid] } else { [object[]]@() }
      $maxEng = if ($gMax -and $gMax.ContainsKey($gm.luid)) { [double]$gMax[$gm.luid] } else { $null }
      if ($gm.isNv -and $null -ne $nvData -and -not $nvUsed) {
        $nvUsed = $true
        $gf = [ordered]@{
          name = $nvData.name; util = $nvData.util; memUtil = $nvData.memUtil
          memUsed = $nvData.memUsed; memTotal = $nvData.memTotal
          temp = $nvData.temp; power = $nvData.power; clockMhz = $nvData.clockMhz
          powerLimit = $nvData.powerLimit
          driver = if ($nvData.driver) { $nvData.driver } else { $gm.drv }
          engines = $engArr
        }
        $gs = [ordered]@{
          name = $gf.name; util = $gf.util; memUtil = $gf.memUtil
          memUsed = $gf.memUsed; memTotal = $gf.memTotal
          temp = $gf.temp; power = $gf.power; clockMhz = $gf.clockMhz
          powerLimit = $gf.powerLimit; driver = $gf.driver
        }
        $gpusFull.Add($gf); $gpusSlim.Add($gs)
      } else {
        $mu = $null; $mt = if ($gm.ded -gt 0) { $gm.ded } else { $null }; $mUt = $null
        if ($gMem -and $gMem.ContainsKey($gm.luid)) { $mu = [int64]$gMem[$gm.luid][0] }
        if ($null -ne $mu -and $null -ne $mt -and $mt -gt 0) { $mUt = [math]::Min(100.0, [math]::Round(100.0 * $mu / $mt, 1)) }
        $gf = [ordered]@{
          name = $gm.name; util = $maxEng; memUtil = $mUt; memUsed = $mu; memTotal = $mt
          temp = $null; power = $null; clockMhz = $null; powerLimit = $null; driver = $gm.drv
          engines = $engArr
        }
        $gs = [ordered]@{
          name = $gf.name; util = $gf.util; memUtil = $gf.memUtil; memUsed = $gf.memUsed; memTotal = $gf.memTotal
          temp = $null; power = $null; clockMhz = $null; powerLimit = $null; driver = $gf.driver
        }
        $gpusFull.Add($gf); $gpusSlim.Add($gs)
      }
    }
    if (-not $nvUsed -and $null -ne $nvData) {
      $gf = [ordered]@{
        name = $nvData.name; util = $nvData.util; memUtil = $nvData.memUtil
        memUsed = $nvData.memUsed; memTotal = $nvData.memTotal
        temp = $nvData.temp; power = $nvData.power; clockMhz = $nvData.clockMhz
        powerLimit = $nvData.powerLimit; driver = $nvData.driver
      }
      $gpusFull.Insert(0, $gf); $gpusSlim.Insert(0, $gf)
    }

    $battObj = $null
    if ($pw.BatteryChargeStatus -ne 'NoSystemBattery') {
      $chg = ("$($pw.PowerLineStatus)" -eq 'Online')
      $rem = if (-not $chg -and $pw.BatteryLifeRemaining -ge 0) { [int]$pw.BatteryLifeRemaining } else { $null }
      $battObj = [ordered]@{
        percent = [int][math]::Max(0, [math]::Min(100, [math]::Round($pw.BatteryLifePercent * 100)))
        charging = $chg; remainingSec = $rem; watts = $battWatts; health = $battHealth; cycles = $battCycles
      }
    }
    $upSec = if ($boot) { [int64]((Get-Date) - $boot).TotalSeconds } else { 0 }
    $cores = if ($pdh.ContainsKey('cpuCores')) { [int[]]$pdh['cpuCores'] } else { [int[]]@() }
    $cTot = if ($pdh.ContainsKey('cpuTotal')) { [int]$pdh['cpuTotal'] } else { 0 }
    $mhz = if ($pdh.ContainsKey('cpuMhz')) { [int]$pdh['cpuMhz'] } else { 0 }
    $tz = $pdh['cpuTemp']
    $cKrn = $pdh['cpuKernel']
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $mTot = if ($memA[0] -gt 0) { $memA[0] } else { $st.memTotal }
    $mAvl = if ($memA[1] -ge 0) { $memA[1] } else { [int64]$comp.AvailablePhysicalMemory }
    $mUsed = [math]::Max([int64]0, $mTot - $mAvl)
    $totTh = if ($memA[8] -gt 0) { [int]$memA[8] } else { $pTh }
    $totH = if ($memA[9] -gt 0) { [int]$memA[9] } else { $pH }
    $sMs = $clk.ElapsedMilliseconds - $t0

    $memObj = [ordered]@{
      used = $mUsed; total = $mTot; available = $mAvl
      cached = if ($memA[3] -ge 0) { $memA[3] } else { $null }
      free = $pdh['memFree']
      compressed = $compWs
      committed = if ($memA[4] -ge 0) { $memA[4] } else { $null }
      commitLimit = if ($memA[5] -ge 0) { $memA[5] } else { $null }
      pagedPool = if ($memA[6] -ge 0) { $memA[6] } else { $null }
      nonPagedPool = if ($memA[7] -ge 0) { $memA[7] } else { $null }
    }
    $diskObj = [ordered]@{ read = $dkR; write = $dkW; active = $dkAct; volumes = $vols.ToArray(); disks = $disksArr }
    $netObj = [ordered]@{ down = $netDown; up = $netUp; adapters = $adpArr }
    $cpuObj = [ordered]@{ total = $cTot; cores = $cores; mhz = $mhz; temp = $tz; kernel = $cKrn }

    $slimObj = [ordered]@{
      v = 3; t = $ts; static = $st; uptime = $upSec; processes = $pCnt; threads = $totTh; handles = $totH
      cpu = $cpuObj; mem = $memObj; disk = $diskObj; net = $netObj
      gpu = if ($gpusSlim.Count -gt 0) { $gpusSlim[0] } else { $null }
      gpus = $gpusSlim.ToArray()
      battery = $battObj; top = $top; sampleMs = $sMs
    }
    $fullObj = [ordered]@{
      v = 3; t = $ts; static = $st; uptime = $upSec; processes = $pCnt; threads = $totTh; handles = $totH
      cpu = $cpuObj; mem = $memObj; disk = $diskObj; net = $netObj
      gpu = if ($gpusFull.Count -gt 0) { $gpusFull[0] } else { $null }
      gpus = $gpusFull.ToArray()
      battery = $battObj; top = $top; sampleMs = $sMs
    }
    if ($includeProcs) { $fullObj['procs'] = $procs }

    $slimB64 = [SmMon]::ToB64($slimObj)
    $fullB64 = [SmMon]::ToB64($fullObj)
    [SmMon]::WriteAtomic($latFile, "$ts $fullB64$nl")
    $ring.Add("$ts $slimB64")
    while ($ring.Count -gt $history) { $ring.RemoveAt(0) }
    $apd++
    if ($apd -ge $history) { [SmMon]::WriteAtomic($frmFile, [string]::Join($nl, $ring) + $nl); $apd = 0 }
    else { try { [IO.File]::AppendAllText($frmFile, "$ts $slimB64$nl", $utf8) } catch {} }

    $bk = [int64][math]::Floor($ts / 60000.0)
    if ($null -ne $bAcc -and $bk -ne $bKeyCur -and $bAcc.n -gt 0) {
      $hPt = End-Bucket $bAcc
      try {
        [IO.File]::AppendAllText($hstFile, ([SmMon]::ToJson($hPt)) + $nl, $utf8)
        $histLines++
        if ($histLines -gt $histLogTrim) {
          $cut = $ts - 86400000
          $kept = @(Parse-HistLines (Read-Lines $hstFile) | Where-Object { [int64]$_.t -ge $cut } | Select-Object -Last $histLogMax)
          $kl = New-Object Collections.Generic.List[string]
          foreach ($kp in $kept) { $kl.Add((Encode-Json (Norm-HistPoint $kp))) }
          Write-Atomic $hstFile ($(if ($kl.Count -gt 0) { [string]::Join($nl, $kl) + $nl } else { '' }))
          $histLines = $kl.Count
        }
      } catch {}
      if ([int64]$hPt['t'] -gt $lastLongT) {
        $pendingMin.Add($hPt)
        $tzOff = Get-TzOffsetMs
        if ((Get-LongBucketEnd (Get-LongBucketKey ([int64]$pendingMin[0].t) $longHourMs $tzOff) $longHourMs $tzOff) -le $ts) {
          $flRes = Build-CompleteHourPoints $pendingMin $lastLongT $ts $tzOff
          if ($flRes.flushed.Count -gt 0) {
            try {
              $fl = New-Object Collections.Generic.List[string]
              foreach ($fp in $flRes.flushed) { $fl.Add(([SmMon]::ToJson($fp))) }
              [IO.File]::AppendAllText($longFile, [string]::Join($nl, $fl) + $nl, $utf8)
              $lastLongT = [int64]$flRes.lastLongT
              $pendingMin = $flRes.remaining
            } catch {}
          } else { $pendingMin = $flRes.remaining }
        }
      }
      $bAcc = New-Bucket $bk; $bKeyCur = $bk
    } elseif ($null -eq $bAcc) {
      $bAcc = New-Bucket $bk; $bKeyCur = $bk
    }
    $mPct = if ($mTot -gt 0) { 100.0 * $mUsed / $mTot } else { 0.0 }
    $gUt0 = if ($gpusSlim.Count -gt 0) { $gpusSlim[0]['util'] } else { $null }
    $gTp0 = if ($gpusSlim.Count -gt 0) { $gpusSlim[0]['temp'] } else { $null }
    Add-Bucket $bAcc $cTot $mPct $gUt0 $tz $gTp0 $dkR $dkW $netDown $netUp $top

    $today = [DateTime]::Now.Date
    if ($today -ne $lastCompDate) {
      $lastCompDate = $today
      Invoke-LongCompaction $ts | Out-Null
    }

    $lTick = $now
    $targetMs = if ($isIdle) { $idleIntervalMs } else { $intervalMs }
    $w = $targetMs - ($clk.ElapsedMilliseconds - $t0)
    if ($w -gt 0) {
      if ($isIdle) {
        while ($w -gt 0) {
          Start-Sleep -Milliseconds ([math]::Min(1000, $w))
          if (-not [IO.File]::Exists($hbFile) -or (Get-HbAgeMs) -le $idleHbMs) {
            $remAct = $intervalMs - ($clk.ElapsedMilliseconds - $t0)
            if ($remAct -gt 0) { Start-Sleep -Milliseconds $remAct }
            break
          }
          if ([IO.File]::Exists($verFile)) {
            $vm2 = [IO.File]::GetLastWriteTimeUtc($verFile).Ticks
            if ($vm2 -ne $verMtime) { break }
          }
          $w = $targetMs - ($clk.ElapsedMilliseconds - $t0)
        }
      } else {
        Start-Sleep -Milliseconds $w
      }
    }
  }
} finally {
  try { [SmMon]::ClosePdh() } catch {}
  try { if ($cim) { Remove-CimSession $cim } } catch {}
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

const BOOTSTRAP_CHUNK_CHARS = 320;

/**
 * Short probe command sent first on connect. If the current script version is already installed,
 * it starts the viewer immediately; otherwise it prints `@@SM-INSTALL@@` (or `@@SM-UNSUPPORTED@@`
 * on macOS when neither `node` nor an Electron parent runtime is available).
 */
export function buildSystemMonitorProbeCommand(os: SystemMonitorOs): string | null {
  if (os === "android" || os === "ios") {
    return MOBILE_SYSTEM_MONITOR_PROBE_COMMAND;
  }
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
      // Reading the payload as plain console lines skips PSReadLine, which redraws every keystroke.
      `$__sm='';while(($__l=[Console]::In.ReadLine()) -ne '.'){$__sm+=$__l}\r`,
    ];
    for (let offset = 0; offset < encoded.length; offset += BOOTSTRAP_CHUNK_CHARS) {
      chunks.push(`${encoded.slice(offset, offset + BOOTSTRAP_CHUNK_CHARS)}\r`);
    }
    chunks.push(".\r");
    chunks.push(
      `$d=Join-Path $env:USERPROFILE '.glasscode\\system-monitor';[IO.Directory]::CreateDirectory($d)|Out-Null;$p=Join-Path $d 'recorder.ps1'\r`,
    );
    chunks.push(
      `[IO.File]::WriteAllBytes("$p.$PID.tmp",[Convert]::FromBase64String($__sm));try{[IO.File]::Replace("$p.$PID.tmp",$p,[NullString]::Value,$true)}catch{[IO.File]::Delete($p);[IO.File]::Move("$p.$PID.tmp",$p)}\r`,
    );
    chunks.push(
      `if($__sm.Length -eq ${encoded.length}){[IO.File]::WriteAllText((Join-Path $d 'version'),'${SYSTEM_MONITOR_SCRIPT_VERSION}',(New-Object Text.UTF8Encoding($false)));powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "$p" -Mode view}\r`,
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
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const FRAME_LINE_WIDTH = 200;
const utf8Encoder = new TextEncoder();

function encodeAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u0080-\uffff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function encodeBase64Bytes(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out +=
      BASE64_ALPHABET[(triple >> 18) & 0x3f]! +
      BASE64_ALPHABET[(triple >> 12) & 0x3f]! +
      (hasB1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f]! : "=") +
      (hasB2 ? BASE64_ALPHABET[triple & 0x3f]! : "=");
  }
  return out;
}

// Escapes non-ASCII to \uXXXX and uses pure-JS base64 so Hermes and atob-based decoders round-trip cleanly.
export function encodeSystemMonitorFrame(
  payload:
    | SystemMonitorSample
    | { readonly k: "history"; readonly points: readonly SystemMonitorHistoryPoint[] },
): string {
  const b64 = encodeBase64Bytes(utf8Encoder.encode(encodeAsciiJson(payload)));
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += FRAME_LINE_WIDTH) {
    lines.push(b64.slice(i, i + FRAME_LINE_WIDTH));
  }
  return `@@SM:\n${lines.join("\n")}\n:MS@@\n`;
}

export type SystemMonitorMarker = "install" | "unsupported";

export function detectSystemMonitorMarker(text: string): SystemMonitorMarker | null {
  const clean = text.replace(ANSI_RE, "");
  if (clean.includes(SYSTEM_MONITOR_UNSUPPORTED_MARKER)) return "unsupported";
  if (clean.includes(SYSTEM_MONITOR_INSTALL_MARKER)) return "install";
  return null;
}

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const asNullableNumber = (v: unknown): number | null => (isFiniteNumber(v) ? v : null);

function decodeHistoryPoint(raw: unknown): SystemMonitorHistoryPoint | null {
  if (!isRecord(raw)) return null;
  const t = raw.t;
  const cpu = isFiniteNumber(raw.c) ? raw.c : raw.cpu;
  const mem = isFiniteNumber(raw.m) ? raw.m : raw.mem;
  const read = isFiniteNumber(raw.r) ? raw.r : raw.read;
  const write = isFiniteNumber(raw.w) ? raw.w : raw.write;
  const down = isFiniteNumber(raw.d) ? raw.d : raw.down;
  const up = isFiniteNumber(raw.u) ? raw.u : raw.up;
  if (
    !isFiniteNumber(t) ||
    t <= 0 ||
    !isFiniteNumber(cpu) ||
    !isFiniteNumber(mem) ||
    !isFiniteNumber(read) ||
    !isFiniteNumber(write) ||
    !isFiniteNumber(down) ||
    !isFiniteNumber(up)
  ) {
    return null;
  }
  const gpu = asNullableNumber(raw.g !== undefined ? raw.g : raw.gpu);
  const cpuTemp = asNullableNumber(raw.ct !== undefined ? raw.ct : raw.cpuTemp);
  const gpuTemp = asNullableNumber(raw.gt !== undefined ? raw.gt : raw.gpuTemp);
  const topRaw = Array.isArray(raw.p) ? raw.p : Array.isArray(raw.top) ? raw.top : [];
  const top: SystemMonitorProcess[] = [];
  for (const entry of topRaw) {
    if (Array.isArray(entry) && entry.length >= 3) {
      if (typeof entry[0] === "string" && isFiniteNumber(entry[1]) && isFiniteNumber(entry[2])) {
        top.push({ name: entry[0], cpu: entry[1], mem: entry[2] });
      }
    } else if (isRecord(entry)) {
      if (
        typeof entry.name === "string" &&
        isFiniteNumber(entry.cpu) &&
        isFiniteNumber(entry.mem)
      ) {
        top.push({ name: entry.name, cpu: entry.cpu, mem: entry.mem });
      }
    }
  }
  return { t, cpu, mem, gpu, cpuTemp, gpuTemp, read, write, down, up, top };
}

function sanitizeGpu(raw: unknown): SystemMonitorGpu | null {
  if (!isRecord(raw) || typeof raw.name !== "string") return null;
  let engines: { readonly name: string; readonly util: number }[] | undefined;
  if (raw.engines !== undefined) {
    if (Array.isArray(raw.engines)) {
      const valid: { readonly name: string; readonly util: number }[] = [];
      for (const e of raw.engines) {
        if (isRecord(e) && typeof e.name === "string" && isFiniteNumber(e.util)) {
          valid.push({ name: e.name, util: e.util });
        }
      }
      engines = valid;
    }
  }
  const base: SystemMonitorGpu = {
    name: raw.name,
    util: asNullableNumber(raw.util),
    memUtil: asNullableNumber(raw.memUtil),
    memUsed: asNullableNumber(raw.memUsed),
    memTotal: asNullableNumber(raw.memTotal),
    temp: asNullableNumber(raw.temp),
    power: asNullableNumber(raw.power),
    clockMhz: asNullableNumber(raw.clockMhz),
    ...(raw.powerLimit !== undefined ? { powerLimit: asNullableNumber(raw.powerLimit) } : {}),
    ...(raw.driver !== undefined
      ? { driver: typeof raw.driver === "string" ? raw.driver : null }
      : {}),
    ...(engines !== undefined ? { engines } : {}),
  };
  return base;
}

function sanitizeDisks(raw: unknown): SystemMonitorDisk[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SystemMonitorDisk[] = [];
  for (const item of raw) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      typeof item.name !== "string" ||
      !Array.isArray(item.volumes) ||
      !isFiniteNumber(item.read) ||
      !isFiniteNumber(item.write) ||
      !isFiniteNumber(item.active)
    ) {
      continue;
    }
    const volumes = item.volumes.filter((v): v is string => typeof v === "string");
    const kind = item.kind === "ssd" || item.kind === "hdd" ? item.kind : null;
    const health =
      item.health === "good" || item.health === "warning" || item.health === "bad"
        ? item.health
        : null;
    out.push({
      id: item.id,
      name: item.name,
      kind,
      bus: typeof item.bus === "string" ? item.bus : null,
      volumes,
      size: asNullableNumber(item.size),
      read: item.read,
      write: item.write,
      active: item.active,
      latencyMs: asNullableNumber(item.latencyMs),
      health,
    });
  }
  return out;
}

function sanitizeAdapters(raw: unknown): SystemMonitorAdapter[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SystemMonitorAdapter[] = [];
  for (const item of raw) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      typeof item.name !== "string" ||
      !isFiniteNumber(item.down) ||
      !isFiniteNumber(item.up)
    ) {
      continue;
    }
    const kind =
      item.kind === "wifi" ||
      item.kind === "ethernet" ||
      item.kind === "virtual" ||
      item.kind === "other"
        ? item.kind
        : "other";
    out.push({
      id: item.id,
      name: item.name,
      kind,
      linkMbps: asNullableNumber(item.linkMbps),
      ipv4: typeof item.ipv4 === "string" ? item.ipv4 : null,
      down: item.down,
      up: item.up,
    });
  }
  return out;
}

function sanitizeProcs(raw: unknown): SystemMonitorProcessGroup[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SystemMonitorProcessGroup[] = [];
  for (const item of raw) {
    if (
      !isRecord(item) ||
      typeof item.name !== "string" ||
      !isFiniteNumber(item.cpu) ||
      !isFiniteNumber(item.mem) ||
      !isFiniteNumber(item.count) ||
      !isFiniteNumber(item.pid)
    ) {
      continue;
    }
    out.push({
      name: item.name,
      cpu: item.cpu,
      mem: item.mem,
      count: item.count,
      pid: item.pid,
      threads: asNullableNumber(item.threads),
      handles: asNullableNumber(item.handles),
      read: asNullableNumber(item.read),
      write: asNullableNumber(item.write),
    });
  }
  return out;
}

function sanitizeSample(raw: unknown): SystemMonitorSample | null {
  if (!isRecord(raw) || !isFiniteNumber(raw.t)) return null;
  if (!isRecord(raw.cpu) || !Array.isArray(raw.cpu.cores)) return null;
  if (!isRecord(raw.mem) || !isFiniteNumber(raw.mem.used) || !isFiniteNumber(raw.mem.total)) {
    return null;
  }
  if (!isRecord(raw.disk) || !Array.isArray(raw.disk.volumes)) return null;
  if (!Array.isArray(raw.top)) return null;

  // Validate optional arrays/nested objects field-safely so malformed optional fields never crash the UI.
  let mutated = false;
  const copy: Record<string, unknown> = { ...raw };

  if (raw.disk.disks !== undefined) {
    const cleanDisks = sanitizeDisks(raw.disk.disks);
    const nextDisk: Record<string, unknown> = { ...raw.disk };
    if (cleanDisks !== undefined) nextDisk.disks = cleanDisks;
    else delete nextDisk.disks;
    copy.disk = nextDisk;
    mutated = true;
  }

  if (isRecord(raw.net) && raw.net.adapters !== undefined) {
    const cleanAdapters = sanitizeAdapters(raw.net.adapters);
    const nextNet: Record<string, unknown> = { ...raw.net };
    if (cleanAdapters !== undefined) nextNet.adapters = cleanAdapters;
    else delete nextNet.adapters;
    copy.net = nextNet;
    mutated = true;
  }

  if (raw.gpu !== undefined && raw.gpu !== null) {
    copy.gpu = sanitizeGpu(raw.gpu);
    mutated = true;
  }

  if (raw.gpus !== undefined) {
    if (Array.isArray(raw.gpus)) {
      const cleanGpus: SystemMonitorGpu[] = [];
      for (const g of raw.gpus) {
        const clean = sanitizeGpu(g);
        if (clean) cleanGpus.push(clean);
      }
      copy.gpus = cleanGpus;
    } else {
      delete copy.gpus;
    }
    mutated = true;
  }

  if (raw.procs !== undefined) {
    const cleanProcs = sanitizeProcs(raw.procs);
    if (cleanProcs !== undefined) copy.procs = cleanProcs;
    else delete copy.procs;
    mutated = true;
  }

  if (raw.battery !== undefined && raw.battery !== null) {
    if (!isRecord(raw.battery) || !isFiniteNumber(raw.battery.percent)) {
      copy.battery = null;
      mutated = true;
    }
  }

  return (mutated ? copy : raw) as unknown as SystemMonitorSample;
}

/** Decodes every complete frame in `text`; `rest` is the unfinished tail to keep for the next read. */
export function extractSystemMonitorSamples(text: string): {
  readonly samples: SystemMonitorSample[];
  readonly history: SystemMonitorHistoryPoint[];
  readonly rest: string;
} {
  const samples: SystemMonitorSample[] = [];
  const history: SystemMonitorHistoryPoint[] = [];
  let consumed = 0;
  for (const match of text.matchAll(FRAME_RE)) {
    consumed = match.index + match[0].length;
    try {
      const parsed: unknown = JSON.parse(atob(match[1]!.replace(NOISE_RE, "")));
      if (isRecord(parsed) && parsed.k === "history" && Array.isArray(parsed.points)) {
        for (const item of parsed.points) {
          const point = decodeHistoryPoint(item);
          if (point) history.push(point);
        }
        continue;
      }
      const clean = sanitizeSample(parsed);
      if (clean) samples.push(clean);
    } catch {
      // A frame cut by a terminal reset is dropped; the next one arrives in a couple of seconds.
    }
  }
  const tail = text.slice(consumed);
  const open = tail.lastIndexOf("@@SM:");
  return { samples, history, rest: open === -1 ? "" : tail.slice(open) };
}
