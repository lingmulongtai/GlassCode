import {
  formatSystemBytes,
  type SystemMonitorGpu,
  type SystemMonitorSample,
  type SystemMonitorVolume,
} from "./systemMonitor";

export type PcCleanupKind = "memory" | "storage";
export type RemoteComputerOs = "macos" | "windows" | "other";

export interface PcCleanupPromptInput {
  readonly kind: PcCleanupKind;
  readonly computerLabel: string;
  readonly sample: SystemMonitorSample | null;
  readonly locale?: string | null | undefined;
}

export interface PcCleanupThreadTitleInput {
  readonly kind: PcCleanupKind;
  readonly computerLabel: string;
  readonly locale?: string | null | undefined;
}

const GIB = 1024 ** 3;
const WINDOWS_DRIVE_RE = /^[a-z]:(?:[\\/].*)?$/i;
const WINDOWS_OS_RE = /\b(?:windows|win32|win64)\b/i;
const MACOS_OS_RE = /\b(?:macos|mac\s*os|darwin|os\s*x)\b/i;
const LINUX_OS_RE = /\b(?:linux|ubuntu|debian|fedora|arch|nixos|alpine|centos|rhel)\b/i;
const MAC_HOST_RE = /\b(?:macbook|imac|mac[\s_-]?(?:mini|studio|pro))\b/i;

function isJapaneseLocale(locale: string | null | undefined): boolean {
  return (locale ?? "").trim().toLowerCase().startsWith("ja");
}

function formatGbNumber(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  const gb = safe / GIB;
  if (gb >= 100) return String(Math.round(gb));
  return gb.toFixed(1).replace(/\.0$/, "");
}

function formatPercent(used: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((Math.max(0, used) / total) * 100)));
}

function volumeNamesFromSample(sample: SystemMonitorSample): readonly string[] {
  const names: string[] = [];
  for (const volume of sample.disk.volumes) {
    if (volume.name) names.push(volume.name);
  }
  for (const disk of sample.disk.disks ?? []) {
    for (const volumeName of disk.volumes) {
      if (volumeName) names.push(volumeName);
    }
  }
  return names;
}

export function detectRemoteComputerOs(
  sample: SystemMonitorSample | null | undefined,
): RemoteComputerOs {
  if (!sample) return "other";

  const os = sample.static.os.trim();
  if (WINDOWS_OS_RE.test(os)) return "windows";
  if (MACOS_OS_RE.test(os)) return "macos";
  if (LINUX_OS_RE.test(os)) return "other";

  const volumeNames = volumeNamesFromSample(sample);
  if (volumeNames.some((name) => WINDOWS_DRIVE_RE.test(name.trim()))) {
    return "windows";
  }
  if (
    volumeNames.some((name) => {
      const trimmed = name.trim();
      return trimmed.startsWith("/System/Volumes/") || trimmed.startsWith("/Volumes/");
    })
  ) {
    return "macos";
  }

  if (sample.mem.wired != null) return "macos";
  if (sample.mem.pagedPool != null || sample.mem.nonPagedPool != null) return "windows";

  const host = sample.static.host.trim();
  if (MAC_HOST_RE.test(host)) return "macos";

  return "other";
}

export function buildPcCleanupThreadTitle(input: PcCleanupThreadTitleInput): string {
  const label = input.computerLabel.trim();
  const isJa = isJapaneseLocale(input.locale);
  if (isJa) {
    const action = input.kind === "memory" ? "メモリ解放" : "ストレージ解放";
    return label ? `${action} · ${label}` : action;
  }
  const action = input.kind === "memory" ? "Free memory" : "Free storage";
  return label ? `${action} · ${label}` : action;
}

interface TopMemoryConsumer {
  readonly name: string;
  readonly mem: number;
  readonly count: number | null;
}

function extractTopMemoryProcesses(sample: SystemMonitorSample): readonly TopMemoryConsumer[] {
  const source: readonly TopMemoryConsumer[] =
    sample.procs && sample.procs.length > 0
      ? sample.procs.map((proc) => ({
          name: proc.name.trim(),
          mem: proc.mem,
          count: proc.count > 1 ? proc.count : null,
        }))
      : sample.top.map((proc) => ({
          name: proc.name.trim(),
          mem: proc.mem,
          count: null,
        }));

  return [...source]
    .filter((proc) => proc.name.length > 0 && Number.isFinite(proc.mem) && proc.mem > 0)
    .sort((a, b) => b.mem - a.mem)
    .slice(0, 3);
}

function extractGpusWithVram(sample: SystemMonitorSample): readonly SystemMonitorGpu[] {
  const list = sample.gpus && sample.gpus.length > 0 ? sample.gpus : sample.gpu ? [sample.gpu] : [];
  return list.filter(
    (gpu) =>
      gpu.memUsed != null &&
      gpu.memTotal != null &&
      Number.isFinite(gpu.memUsed) &&
      Number.isFinite(gpu.memTotal) &&
      gpu.memTotal > 0,
  );
}

function isPrimarySystemVolume(volume: SystemMonitorVolume, os: RemoteComputerOs): boolean {
  const name = volume.name.trim();
  if (os === "windows") return /^c:(?:[\\/])?$/i.test(name);
  return name === "/" || name === "/System/Volumes/Data";
}

function orderedVolumes(
  sample: SystemMonitorSample,
  os: RemoteComputerOs,
): readonly SystemMonitorVolume[] {
  return [...sample.disk.volumes]
    .filter((volume) => Number.isFinite(volume.size) && volume.size > 0)
    .sort((a, b) => {
      const aPrimary = isPrimarySystemVolume(a, os) ? 0 : 1;
      const bPrimary = isPrimarySystemVolume(b, os) ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return b.size - a.size;
    })
    .slice(0, 4);
}

function formatVolumeName(volume: SystemMonitorVolume): string {
  const name = volume.name.trim();
  const label = volume.label.trim();
  if (label && label.toLowerCase() !== name.toLowerCase()) {
    return `${name} (${label})`;
  }
  return name || label || "/";
}

function buildMemorySnapshotLines(
  sample: SystemMonitorSample,
  computerLabel: string,
  isJa: boolean,
): readonly string[] {
  const lines: string[] = [];
  const host = sample.static.host.trim() || computerLabel;
  const osText = sample.static.os.trim();
  if (host || osText) {
    lines.push(
      isJa
        ? `- 対象PC: ${[host, osText ? `(${osText})` : ""].filter(Boolean).join(" ")}`
        : `- Target computer: ${[host, osText ? `(${osText})` : ""].filter(Boolean).join(" ")}`,
    );
  }

  if (sample.mem.total > 0) {
    const pct = formatPercent(sample.mem.used, sample.mem.total);
    const ramParts = [
      `RAM ${formatGbNumber(sample.mem.used)} / ${formatGbNumber(sample.mem.total)} GB (${pct}%)`,
    ];
    if (sample.mem.available != null && Number.isFinite(sample.mem.available)) {
      ramParts.push(
        isJa
          ? `利用可能 ${formatGbNumber(sample.mem.available)} GB`
          : `${formatGbNumber(sample.mem.available)} GB available`,
      );
    }
    if (sample.mem.compressed != null && sample.mem.compressed > 0) {
      ramParts.push(
        isJa
          ? `圧縮 ${formatSystemBytes(sample.mem.compressed)}`
          : `compressed ${formatSystemBytes(sample.mem.compressed)}`,
      );
    }
    lines.push(`- ${ramParts.join(" · ")}`);
  }

  if (sample.mem.swapUsed != null && sample.mem.swapUsed > 0) {
    lines.push(
      isJa
        ? `- スワップ使用量: ${formatSystemBytes(sample.mem.swapUsed)}`
        : `- Swap used: ${formatSystemBytes(sample.mem.swapUsed)}`,
    );
  }

  for (const gpu of extractGpusWithVram(sample)) {
    const pct = formatPercent(gpu.memUsed!, gpu.memTotal!);
    lines.push(
      `- VRAM (${gpu.name}): ${formatGbNumber(gpu.memUsed!)} / ${formatGbNumber(gpu.memTotal!)} GB (${pct}%)`,
    );
  }

  const topProcs = extractTopMemoryProcesses(sample);
  if (topProcs.length > 0) {
    const formatted = topProcs
      .map((proc) =>
        proc.count != null
          ? `${proc.name} (${formatSystemBytes(proc.mem)}, ×${proc.count})`
          : `${proc.name} (${formatSystemBytes(proc.mem)})`,
      )
      .join(", ");
    lines.push(
      isJa ? `- メモリ消費上位プロセス: ${formatted}` : `- Top memory processes: ${formatted}`,
    );
  }

  return lines;
}

function buildStorageSnapshotLines(
  sample: SystemMonitorSample,
  os: RemoteComputerOs,
  computerLabel: string,
  isJa: boolean,
): readonly string[] {
  const lines: string[] = [];
  const host = sample.static.host.trim() || computerLabel;
  const osText = sample.static.os.trim();
  if (host || osText) {
    lines.push(
      isJa
        ? `- 対象PC: ${[host, osText ? `(${osText})` : ""].filter(Boolean).join(" ")}`
        : `- Target computer: ${[host, osText ? `(${osText})` : ""].filter(Boolean).join(" ")}`,
    );
  }

  for (const volume of orderedVolumes(sample, os)) {
    const used = Math.max(0, volume.size - volume.free);
    const pct = formatPercent(used, volume.size);
    const volLabel = formatVolumeName(volume);
    lines.push(
      isJa
        ? `- ボリューム ${volLabel}: 空き ${formatGbNumber(volume.free)} GB / 合計 ${formatGbNumber(volume.size)} GB (使用率 ${pct}%)`
        : `- Volume ${volLabel}: ${formatGbNumber(volume.free)} GB free / ${formatGbNumber(volume.size)} GB total (${pct}% used)`,
    );
  }

  return lines;
}

function buildMemoryPromptJa(
  computerName: string,
  os: RemoteComputerOs,
  snapshotLines: readonly string[],
): string {
  const osInspectionHints =
    os === "windows"
      ? [
          "PowerShell (`Get-CimInstance Win32_OperatingSystem`, `Get-Process | Sort-Object WorkingSet64 -Descending`, 必要なら `nvidia-smi` やプール消費状況) で現在のRAM・VRAM使用状況を確認してください。",
          "アイドル状態のローカルAI/モデルサーバー (Ollama, llama-server, ComfyUI, LM Studio 等) や孤立した開発用ビルドデーモン、再生成可能な一時キャッシュを優先的に確認してください。",
        ]
      : os === "macos"
        ? [
            "`vm_stat`, `memory_pressure`, `sysctl vm.swapusage`, `ps -eo pid,rss,comm | sort -k2 -rn | head -n 20` などで現在のRAM・ユニファイドメモリ・スワップ使用状況を確認してください。",
            "アイドル状態のローカルAI/MLX/Ollamaサーバーや孤立した開発デーモン (Gradle/Node/言語サーバー等)、再生成可能な一時キャッシュを優先的に確認してください。",
          ]
        : [
            "OS標準のコマンド (`free -h`, `ps`, GPUがあれば `nvidia-smi`) で現在のRAM・VRAM使用状況を確認してください。",
            "アイドル状態のローカルAI/モデルランタイムや孤立した開発デーモン、再生成可能な一時キャッシュを優先的に確認してください。",
          ];

  return [
    `${computerName} のメモリ (RAM / VRAM) を安全に診断・解放してください。`,
    "※このタスクはユーザーが GlassCode のシステムモニターから直接実行しています。一時チャットの原則 (永続メモリ/スキル編集禁止・Git操作禁止・ユーザープロジェクトや個人ファイルの変更禁止) を守りつつ、システム状態の診断と安全なキャッシュ・アイドルプロセスの解放を行ってください。",
    ...(snapshotLines.length > 0 ? ["", "## 現在のライブ計測値", ...snapshotLines] : []),
    "",
    "## 手順",
    `1. まず現在のRAM / VRAM消費元を診断してください。${osInspectionHints[0]}`,
    `2. ${osInspectionHints[1]}`,
    "3. 明らかに安全で再生成可能なキャッシュや、完全にアイドルなバックグラウンドのモデル/開発ランタイムのみ安全に解放してください。",
    "4. 解放前後の空きRAM (および該当する場合はVRAM) を GB 単位で比較報告し、他にメモリを大きく消費しているアプリがあればユーザー判断用に一覧で提示してください。",
    "",
    "## 安全ルール (厳守)",
    "- T3 Code / GlassCode サーバー、SSH/リモート接続・トンネル、作業中のドキュメントや未保存データがある可能性のあるアプリ・ブラウザは絶対に強制終了しないでください。",
    "- ユーザーが操作中のアプリや判断に迷うプロセスを終了する前には、必ずユーザーに確認してください。",
  ].join("\n");
}

function buildMemoryPromptEn(
  computerName: string,
  os: RemoteComputerOs,
  snapshotLines: readonly string[],
): string {
  const osInspectionHints =
    os === "windows"
      ? [
          "Inspect current RAM and VRAM usage with PowerShell (`Get-CimInstance Win32_OperatingSystem`, `Get-Process | Sort-Object WorkingSet64 -Descending`, and `nvidia-smi` if an NVIDIA GPU is present).",
          "Check for idle local AI/model runtimes (Ollama, llama-server, ComfyUI, LM Studio), orphaned dev/build daemons, and safe regenerable caches first.",
        ]
      : os === "macos"
        ? [
            "Inspect current RAM, unified memory, and swap usage with `vm_stat`, `memory_pressure`, `sysctl vm.swapusage`, and `ps -eo pid,rss,comm | sort -k2 -rn | head -n 20`.",
            "Check for idle local AI/MLX/Ollama servers, orphaned dev/build daemons (language servers, Gradle/Node workers), and safe regenerable caches first.",
          ]
        : [
            "Inspect current RAM and VRAM usage with standard OS tools (`free -h`, `ps`, and `nvidia-smi` if applicable).",
            "Check for idle local AI/model runtimes, orphaned dev/build daemons, and safe regenerable caches first.",
          ];

  return [
    `Safely diagnose and free memory (RAM / VRAM) on ${computerName}.`,
    "Note: This task was explicitly launched by the user from GlassCode System Monitor. Keep temporary-chat hygiene (no persistent memory/skill edits, no git operations, no changes to user projects or documents) while performing read-only diagnostics and safe cache / idle runtime cleanup.",
    ...(snapshotLines.length > 0 ? ["", "## Live telemetry snapshot", ...snapshotLines] : []),
    "",
    "## Steps",
    `1. Diagnose the top RAM / VRAM consumers first. ${osInspectionHints[0]}`,
    `2. ${osInspectionHints[1]}`,
    "3. Safely release only clearly regenerable caches and genuinely idle background model or dev runtimes.",
    "4. Report before and after free RAM (and VRAM if applicable) in GB, what was cleaned, and list any remaining high-memory apps for the user to close manually.",
    "",
    "## Safety rules (strict)",
    "- NEVER force-kill the T3 Code / GlassCode server, active remote/SSH/tunnel processes, active user documents, or apps/browsers that may have unsaved work.",
    "- Always ask the user before closing any interactive application or ambiguous process.",
  ].join("\n");
}

function buildStoragePromptJa(
  computerName: string,
  os: RemoteComputerOs,
  snapshotLines: readonly string[],
): string {
  const osTargets =
    os === "windows"
      ? [
          "一時ファイル (`%TEMP%`, 権限内でアクセス可能な `C:\\Windows\\Temp`)",
          "パッケージ・開発キャッシュ (`npm`, `pnpm`, `yarn`, `pip`, `uv`, `cargo`, `gradle`, `nuget` など)",
          "ビルド生成物やアイドル状態のモデルキャッシュ (Hugging Face / Ollama などの大容量キャッシュはサイズを報告し、未確認のモデル本体削除は必ず確認)",
          "ごみ箱 (Recycle Bin) の使用容量",
        ]
      : os === "macos"
        ? [
            "Xcode 関連 (`~/Library/Developer/Xcode/DerivedData`, 古いキャッシュ)",
            "パッケージ・開発キャッシュ (CocoaPods, `pnpm`, `npm`, `uv`, `pip`, Homebrew `brew cleanup`)",
            "`/tmp` および `~/Library/Caches` 内の安全に再生成可能な古いキャッシュ",
            "アイドル状態のローカルAI/モデルキャッシュ (Hugging Face / MLX / Ollama 等はサイズを報告し、モデル本体削除前には必ず確認)",
          ]
        : [
            "`/tmp` および `~/.cache` 内の安全に再生成可能なキャッシュ",
            "パッケージ・開発キャッシュ (`npm`, `pnpm`, `pip`, `uv`, `cargo`, `go` など)",
            "ビルド生成物やアイドル状態のモデルキャッシュ (モデル本体削除前には必ず確認)",
          ];

  return [
    `${computerName} のストレージ空き容量を安全に診断・解放してください。`,
    "※このタスクはユーザーが GlassCode のシステムモニターから直接実行しています。一時チャットの原則 (永続メモリ/スキル編集禁止・Git操作禁止・ユーザープロジェクトや個人ファイルの変更禁止) を守りつつ、容量消費の調査と明らかに安全な再生成可能キャッシュの削除を行ってください。",
    ...(snapshotLines.length > 0 ? ["", "## 現在のライブ計測値", ...snapshotLines] : []),
    "",
    "## 優先確認対象",
    ...osTargets.map((item) => `- ${item}`),
    "",
    "## 手順",
    "1. まず主要な大容量フォルダと再生成可能なキャッシュの容量を計測・整理してください。",
    "2. 明らかに安全で再生成可能なキャッシュのみ自動で削除してください。ユーザー所有ファイル、ダウンロード、ドキュメント、写真、コード、設定/秘密鍵、大容量AIモデル、判断に迷うフォルダは絶対に削除せず、先にユーザーへ確認してください。",
    "3. 解放できた正確な容量 (GB) と解放前後のディスク空き容量、削除した項目、および残っている大容量フォルダ上位を報告してください。",
  ].join("\n");
}

function buildStoragePromptEn(
  computerName: string,
  os: RemoteComputerOs,
  snapshotLines: readonly string[],
): string {
  const osTargets =
    os === "windows"
      ? [
          "Temp directories (`%TEMP%`, user-accessible `C:\\Windows\\Temp`)",
          "Package & dev caches (`npm`, `pnpm`, `yarn`, `pip`, `uv`, `cargo`, `gradle`, `nuget`)",
          "Build artifacts and idle Hugging Face / local model caches (report large downloaded models and ask before removing model weights)",
          "Recycle Bin usage",
        ]
      : os === "macos"
        ? [
            "Xcode DerivedData (`~/Library/Developer/Xcode/DerivedData`) and regenerable build caches",
            "Package & dev caches (CocoaPods, `pnpm`, `npm`, `uv`, `pip`, Homebrew `brew cleanup`)",
            "`/tmp` and safe regenerable caches under `~/Library/Caches`",
            "Idle local AI / Hugging Face / MLX / Ollama caches (report large model weights and ask before deleting them)",
          ]
        : [
            "`/tmp` and safe regenerable caches under `~/.cache`",
            "Package & dev caches (`npm`, `pnpm`, `pip`, `uv`, `cargo`, `go`)",
            "Build artifacts and idle model caches (ask before deleting downloaded model weights)",
          ];

  return [
    `Safely diagnose and free disk storage on ${computerName}.`,
    "Note: This task was explicitly launched by the user from GlassCode System Monitor. Keep temporary-chat hygiene (no persistent memory/skill edits, no git operations, no changes to user projects or personal files) while inspecting disk usage and cleaning only clearly safe regenerable caches.",
    ...(snapshotLines.length > 0 ? ["", "## Live telemetry snapshot", ...snapshotLines] : []),
    "",
    "## Priority inspection targets",
    ...osTargets.map((item) => `- ${item}`),
    "",
    "## Steps",
    "1. Measure the largest disk consumers and safe regenerable caches first.",
    "2. Automatically clean ONLY clearly safe, regenerable caches. NEVER delete user documents, Downloads, photos, source code, credentials, downloaded AI model weights, or anything ambiguous without asking the user first.",
    "3. Report exact GB freed (with before/after free disk space), every cache cleaned, and a ranked list of remaining large folders for the user to review.",
  ].join("\n");
}

export function buildPcCleanupPrompt(input: PcCleanupPromptInput): string {
  const isJa = isJapaneseLocale(input.locale);
  const os = detectRemoteComputerOs(input.sample);
  const computerName =
    input.computerLabel.trim() ||
    input.sample?.static.host.trim() ||
    (isJa ? "このPC" : "this computer");

  if (input.kind === "memory") {
    const snapshotLines = input.sample
      ? buildMemorySnapshotLines(input.sample, computerName, isJa)
      : [];
    return isJa
      ? buildMemoryPromptJa(computerName, os, snapshotLines)
      : buildMemoryPromptEn(computerName, os, snapshotLines);
  }

  const snapshotLines = input.sample
    ? buildStorageSnapshotLines(input.sample, os, computerName, isJa)
    : [];
  return isJa
    ? buildStoragePromptJa(computerName, os, snapshotLines)
    : buildStoragePromptEn(computerName, os, snapshotLines);
}
