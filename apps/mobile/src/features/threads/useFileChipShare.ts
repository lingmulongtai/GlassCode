import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";

import { assetEnvironment } from "../../state/assets";
import { startShareFile } from "../../state/file-transfers";
import { usePreparedConnection } from "../../state/session";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { fileChipShareSource, type FileChipTarget } from "./fileChipMenu";

export function useFileChipShare(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  sourceIdentifier: string,
) {
  const gt = useGT();
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });

  return (target: FileChipTarget) => {
    const source = fileChipShareSource(target, threadId);
    if (!source) return;
    const fileKey = `file-chip:${environmentId}:${JSON.stringify(source.resource)}`;
    void startShareFile({
      fileKey,
      fileName: source.name,
      mimeType: source.mimeType,
      sourceIdentifier,
      resolveUrl: async (signal) => {
        if (httpBaseUrl === null) {
          throw new Error(gt("Reconnect to the environment and try again."));
        }
        const result = await createUrl(
          { environmentId, input: { resource: source.resource } },
          { signal },
        );
        if (signal.aborted) return null;
        const url =
          result._tag === "Success" ? resolveAssetUrl(httpBaseUrl, result.value.relativeUrl) : null;
        if (url === null) {
          throw new Error(gt("The file could not be loaded. Reconnect and try again."));
        }
        return url;
      },
    });
  };
}
