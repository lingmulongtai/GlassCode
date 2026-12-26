import type { DesktopParsecInfo } from "@t3tools/contracts/desktopStream";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

export const PARSEC_DEEP_LINK_URL = "parsec://";

function joinPlatformPath(platform: NodeJS.Platform, segments: ReadonlyArray<string>): string {
  const sep = platform === "win32" ? "\\" : "/";
  return segments
    .map((segment, index) => {
      if (index === 0) return segment.replace(/[\\/]+$/, "");
      return segment.replace(/^[\\/]+|[\\/]+$/g, "");
    })
    .filter((segment) => segment.length > 0)
    .join(sep);
}

export function parsecCandidatePaths(input: {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
}): ReadonlyArray<string> {
  const join = (...segments: ReadonlyArray<string>) => joinPlatformPath(input.platform, segments);

  if (input.platform === "darwin") {
    return ["/Applications/Parsec.app", join(input.homeDir, "Applications", "Parsec.app")];
  }
  if (input.platform === "win32") {
    const programFiles = input.env.ProgramFiles || "C:\\Program Files";
    const programFilesX86 = input.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localAppData = input.env.LocalAppData || join(input.homeDir, "AppData", "Local");
    return [
      join(programFiles, "Parsec", "parsecd.exe"),
      join(programFilesX86, "Parsec", "parsecd.exe"),
      join(localAppData, "Programs", "Parsec", "parsecd.exe"),
    ];
  }
  return [];
}

export const detectParsec = Effect.fn("desktopStream.detectParsec")(function* (overrides?: {
  readonly exists?: (candidatePath: string) => Effect.Effect<boolean>;
}) {
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const homeDir = yield* HostProcess.HomeDirectory;
  const hostName = yield* HostProcess.Hostname;
  const fs = yield* FileSystem.FileSystem;

  const checkExists =
    overrides?.exists ??
    ((candidatePath: string) => fs.exists(candidatePath).pipe(Effect.orElseSucceed(() => false)));

  const candidates = parsecCandidatePaths({
    platform,
    env,
    homeDir,
  });

  let installed = false;
  for (const candidate of candidates) {
    if (yield* checkExists(candidate)) {
      installed = true;
      break;
    }
  }

  return {
    installed,
    hostName,
    deepLinkUrl: PARSEC_DEEP_LINK_URL,
  } satisfies DesktopParsecInfo;
});
