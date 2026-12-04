// Live system stats sampler and base64 frame codec for connected Windows hosts.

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

const SYSTEM_MONITOR_SCRIPT = String.raw`# GlassCode system monitor sampler. The app runs this in a temporary terminal on the
# connected Windows PC and reads one base64 JSON frame per sample between @@SM: and :MS@@.
# WMI perf classes cost ~270 ms each, so only CPU and disk use them; the rest is .NET.
# CIM classes are used instead of Get-Counter because counter paths are localized.
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$intervalMs = __INTERVAL_MS__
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
  foreach ($p in Get-Process) { $map[$p.Id] = @($p.ProcessName, $p.TotalProcessorTime.TotalMilliseconds, $p.WorkingSet64) }
  $map
}
function Write-Frame($frame) {
  $json = $frame | ConvertTo-Json -Compress -Depth 5
  $ascii = [regex]::Replace($json, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
  # ConPTY repaints the last column when it wraps a long line, duplicating a character, so keep lines short.
  $b64 = [regex]::Replace([Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($ascii)), '.{200}', '$0' + [Environment]::NewLine)
  [Console]::Out.WriteLine('@@SM:' + [Environment]::NewLine + $b64 + [Environment]::NewLine + ':MS@@')
  [Console]::Out.Flush()
}

$lastNet = Get-NetTotals
$lastProcs = Get-ProcessTimes
$lastTick = $clock.ElapsedMilliseconds
while ($true) {
  $started = $clock.ElapsedMilliseconds
  $info = @(Get-CimInstance -CimSession $cim Win32_PerfFormattedData_Counters_ProcessorInformation)
  $total = $info | Where-Object Name -eq '_Total' | Select-Object -First 1
  $cores = @($info | Where-Object { $_.Name -match '^\d+,\d+$' } |
      Sort-Object { [int]($_.Name -split ',')[0] }, { [int]($_.Name -split ',')[1] } |
      ForEach-Object { [int]$_.PercentProcessorTime })
  $disk = Get-CimInstance -CimSession $cim Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'" | Select-Object -First 1

  $now = $clock.ElapsedMilliseconds
  $elapsedMs = [math]::Max(1, $now - $lastTick)
  $net = Get-NetTotals
  $procs = Get-ProcessTimes
  $top = @($procs.GetEnumerator() | ForEach-Object {
      $previous = $lastProcs[$_.Key]
      $cpuMs = if ($previous -and $previous[0] -eq $_.Value[0]) { $_.Value[1] - $previous[1] } else { 0 }
      [pscustomobject]@{ name = $_.Value[0]; cpu = $cpuMs; mem = $_.Value[2] }
    } | Where-Object name -ne 'Idle' | Sort-Object cpu -Descending | Select-Object -First 8 | ForEach-Object {
      [ordered]@{ name = $_.name; cpu = [math]::Round(100 * $_.cpu / $elapsedMs / $threads, 1); mem = [int64]$_.mem }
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
  $cpuTotal = if ($cores.Count -gt 0) { [int](($cores | Measure-Object -Average).Average) } elseif ($total) { [int]$total.PercentProcessorTime } else { 0 }
  $diskRead = if ($disk) { [int64]$disk.DiskReadBytesPersec } else { 0 }
  $diskWrite = if ($disk) { [int64]$disk.DiskWriteBytesPersec } else { 0 }
  $diskActive = if ($disk) { [math]::Max(0, 100 - [int]$disk.PercentIdleTime) } else { 0 }
  Write-Frame ([ordered]@{
      v = 1
      t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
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
        down = [int64](1000 * ($net[0] - $lastNet[0]) / $elapsedMs)
        up = [int64](1000 * ($net[1] - $lastNet[1]) / $elapsedMs)
      }
      gpu = $gpu
      battery = if ($power.BatteryChargeStatus -ne 'NoSystemBattery') {
        [ordered]@{ percent = [int]($power.BatteryLifePercent * 100); charging = ("$($power.PowerLineStatus)" -eq 'Online') }
      } else { $null }
      top = $top
      sampleMs = $clock.ElapsedMilliseconds - $started
    })
  $lastNet = $net; $lastProcs = $procs; $lastTick = $now
  $wait = $intervalMs - ($clock.ElapsedMilliseconds - $started)
  if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
}
`;

function buildCompactSamplerScript(intervalMs: number): string {
  return SYSTEM_MONITOR_SCRIPT.replace("__INTERVAL_MS__", String(Math.round(intervalMs)))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .join("\n");
}

/** Single-line -EncodedCommand form kept for callers sending one-shot commands outside ConPTY. */
export function buildSystemMonitorCommand(intervalMs: number): string {
  const script = buildCompactSamplerScript(intervalMs);
  // -EncodedCommand takes base64 of UTF-16LE; the script is ASCII, so each char is two bytes.
  let utf16 = "";
  for (let index = 0; index < script.length; index += 1) {
    utf16 += String.fromCharCode(script.charCodeAt(index), 0);
  }
  return `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${btoa(utf16)}\r`;
}

const BOOTSTRAP_CHUNK_CHARS = 320;

/**
 * Splits the UTF-8 Base64 sampler into short stdin lines so ConPTY and Windows console buffers
 * never truncate a 13+ KB single-line -EncodedCommand.
 */
export function buildSystemMonitorBootstrapChunks(intervalMs: number): readonly string[] {
  const encoded = btoa(buildCompactSamplerScript(intervalMs));
  const chunks: string[] = [
    "powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -Command -\r",
    "$__sm=''\r",
  ];
  for (let offset = 0; offset < encoded.length; offset += BOOTSTRAP_CHUNK_CHARS) {
    chunks.push(`$__sm+='${encoded.slice(offset, offset + BOOTSTRAP_CHUNK_CHARS)}'\r`);
  }
  chunks.push("iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($__sm)))\r");
  return chunks;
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
// ConPTY may wrap long lines or interleave cursor sequences inside a frame.
const NOISE_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\s+/g;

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
