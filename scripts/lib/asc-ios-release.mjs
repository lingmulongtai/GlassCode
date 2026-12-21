#!/usr/bin/env node
/**
 * App Store Connect & Xcode helper shared by local and GitHub Actions iOS TestFlight releases.
 * Reads credentials strictly from environment variables (ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token?.startsWith("--")) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (!next || next.startsWith("--")) {
      flags[key] = "true";
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { command, flags };
}

function requireEnv(name) {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

function createAscJwt() {
  const keyId = requireEnv("ASC_KEY_ID");
  const issuerId = requireEnv("ASC_ISSUER_ID");
  const keyPath = requireEnv("ASC_KEY_PATH");
  const privateKey = fs.readFileSync(keyPath, "utf8");
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const header = b64({ alg: "ES256", kid: keyId, typ: "JWT" });
  const payload = b64({ iss: issuerId, iat: now, exp: now + 900, aud: "appstoreconnect-v1" });
  const sig = crypto
    .sign("sha256", Buffer.from(`${header}.${payload}`), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    })
    .toString("base64url");
  return `${header}.${payload}.${sig}`;
}

async function ascRequest(jwt, method, apiPath, body) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }
  if (!res.ok) {
    const detail =
      json?.errors?.map((e) => `${e.code ?? res.status}: ${e.detail ?? e.title}`).join("; ") ??
      text;
    throw new Error(`ASC API ${method} ${apiPath} failed (HTTP ${res.status}): ${detail}`);
  }
  return json;
}

function certSha1HexFromDerBase64(derBase64) {
  const der = Buffer.from(derBase64, "base64");
  return crypto.createHash("sha1").update(der).digest("hex").toUpperCase();
}

async function cmdNextBuildNumber(flags) {
  const appId = flags["app-id"] ?? requireEnv("ASC_APP_ID");
  const minBuild = Number.parseInt(flags["min-build"] ?? "1", 10);
  const jwt = createAscJwt();
  const data = await ascRequest(
    jwt,
    "GET",
    `/v1/builds?filter[app]=${encodeURIComponent(appId)}&limit=100`,
  );
  let maxVersion = 0;
  for (const build of data?.data ?? []) {
    const num = Number.parseInt(String(build?.attributes?.version ?? ""), 10);
    if (Number.isInteger(num) && num > maxVersion) {
      maxVersion = num;
    }
  }
  const next = Math.max(maxVersion + 1, Number.isInteger(minBuild) && minBuild > 0 ? minBuild : 1);
  process.stdout.write(`${next}\n`);
}

async function cmdSyncProfiles(flags) {
  const bundlePrefix = flags["bundle-prefix"] ?? "com.lingmulongtai.glasscode";
  const outDir =
    flags["out-dir"] ??
    path.join(os.homedir(), "Library/Developer/Xcode/UserData/Provisioning Profiles");
  const manifestPath = flags.manifest;
  const certSha1Filter = flags["cert-sha1"]?.replaceAll(":", "").toUpperCase();
  const profileNamePrefix = flags["profile-prefix"] ?? "GlassCode CI";
  const jwt = createAscJwt();

  // 1. Resolve Distribution certificate
  const certsRes = await ascRequest(jwt, "GET", "/v1/certificates?limit=50");
  const distCerts = (certsRes?.data ?? []).filter((c) => {
    const t = c?.attributes?.certificateType;
    return t === "DISTRIBUTION" || t === "IOS_DISTRIBUTION";
  });
  let selectedCert = null;
  if (certSha1Filter) {
    selectedCert = distCerts.find(
      (c) => certSha1HexFromDerBase64(c.attributes.certificateContent) === certSha1Filter,
    );
    if (!selectedCert) {
      throw new Error(`No Apple Distribution certificate in ASC matched SHA-1 ${certSha1Filter}.`);
    }
  } else {
    selectedCert = distCerts.sort((a, b) =>
      String(b.attributes.expirationDate ?? "").localeCompare(
        String(a.attributes.expirationDate ?? ""),
      ),
    )[0];
    if (!selectedCert) {
      throw new Error("No Apple Distribution certificate found in App Store Connect.");
    }
  }

  // 2. Resolve target Bundle IDs
  const targets = [
    { identifier: bundlePrefix, label: `${profileNamePrefix} AppStore` },
    { identifier: `${bundlePrefix}.widgets`, label: `${profileNamePrefix} Widgets AppStore` },
    { identifier: `${bundlePrefix}.sharing`, label: `${profileNamePrefix} Sharing AppStore` },
  ];

  const bidsRes = await ascRequest(jwt, "GET", "/v1/bundleIds?limit=100");
  const bidByIdentifier = new Map(
    (bidsRes?.data ?? []).map((b) => [b.attributes?.identifier, b.id]),
  );

  // 3. Load existing profiles (with certificates & bundleId relationships)
  const profilesRes = await ascRequest(
    jwt,
    "GET",
    "/v1/profiles?limit=100&include=bundleId,certificates",
  );
  const existingProfiles = profilesRes?.data ?? [];

  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {};

  for (const target of targets) {
    const bundleIdResourceId = bidByIdentifier.get(target.identifier);
    if (!bundleIdResourceId) {
      throw new Error(`Bundle ID ${target.identifier} is not registered in App Store Connect.`);
    }

    // Reuse an ACTIVE IOS_APP_STORE profile matching this bundle ID + certificate + name if present
    let chosen = existingProfiles.find((p) => {
      if (p.attributes?.profileType !== "IOS_APP_STORE") return false;
      if (p.attributes?.profileState !== "ACTIVE") return false;
      if (p.attributes?.name !== target.label) return false;
      const pBid = p.relationships?.bundleId?.data?.id;
      const pCerts = (p.relationships?.certificates?.data ?? []).map((c) => c.id);
      return pBid === bundleIdResourceId && pCerts.includes(selectedCert.id);
    });

    if (!chosen) {
      // Remove stale or mismatched profiles with the exact same CI profile name
      for (const stale of existingProfiles.filter((p) => p.attributes?.name === target.label)) {
        await ascRequest(jwt, "DELETE", `/v1/profiles/${stale.id}`);
      }
      const created = await ascRequest(jwt, "POST", "/v1/profiles", {
        data: {
          type: "profiles",
          attributes: {
            name: target.label,
            profileType: "IOS_APP_STORE",
          },
          relationships: {
            bundleId: { data: { type: "bundleIds", id: bundleIdResourceId } },
            certificates: { data: [{ type: "certificates", id: selectedCert.id }] },
          },
        },
      });
      chosen = created.data;
    }

    const uuid = chosen.attributes.uuid;
    const name = chosen.attributes.name;
    const filePath = path.join(outDir, `${uuid}.mobileprovision`);
    fs.writeFileSync(filePath, Buffer.from(chosen.attributes.profileContent, "base64"));
    manifest[target.identifier] = { uuid, name, path: filePath };
    console.error(`[asc] Synced profile ${target.identifier} -> ${name} (${uuid})`);
  }

  if (manifestPath) {
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  }
  process.stdout.write(JSON.stringify(manifest, null, 2) + "\n");
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function cmdPatchPbxproj(flags) {
  const pbxprojPath = flags.pbxproj;
  const teamId = flags["team-id"];
  const version = flags.version;
  const buildNumber = flags["build-number"];
  const bundlePrefix = flags["bundle-prefix"] ?? "com.lingmulongtai.glasscode";
  const signingStyle = flags["signing-style"] ?? "automatic";
  const manifest = flags.manifest ? JSON.parse(fs.readFileSync(flags.manifest, "utf8")) : {};

  if (!pbxprojPath || !teamId) {
    throw new Error("patch-pbxproj requires --pbxproj and --team-id.");
  }

  const src = fs.readFileSync(pbxprojPath, "utf8");
  const escapedPrefix = bundlePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bundlePattern = new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = (${escapedPrefix}[^;]*);`);

  // Replace each individual XCBuildConfiguration buildSettings block without crossing blocks.
  const updated = src.replace(/buildSettings = \{[^{}]*\};/g, (block) => {
    const match = bundlePattern.exec(block);
    if (!match?.[1]) return block;
    const bundleId = match[1].replaceAll('"', "").trim();

    let next = block;
    const setKey = (key, rawValue) => {
      const pattern = new RegExp(`\\b${key}\\s*=\\s*[^;]*;`);
      if (pattern.test(next)) {
        next = next.replace(pattern, `${key} = ${rawValue};`);
      } else {
        next = next.replace(
          "buildSettings = {",
          `buildSettings = {\n\t\t\t\t${key} = ${rawValue};`,
        );
      }
    };

    setKey("DEVELOPMENT_TEAM", teamId);
    if (version) setKey("MARKETING_VERSION", version);
    if (buildNumber) setKey("CURRENT_PROJECT_VERSION", buildNumber);

    if (signingStyle === "manual") {
      const profile = manifest[bundleId];
      if (!profile) {
        throw new Error(`No provisioning profile entry in manifest for ${bundleId}`);
      }
      setKey("CODE_SIGN_STYLE", "Manual");
      setKey("CODE_SIGN_IDENTITY", '"Apple Distribution"');
      setKey('"CODE_SIGN_IDENTITY[sdk=iphoneos*]"', '"Apple Distribution"');
      setKey("PROVISIONING_PROFILE_SPECIFIER", `"${profile.name}"`);
    } else {
      setKey("CODE_SIGN_STYLE", "Automatic");
    }
    return next;
  });

  fs.writeFileSync(pbxprojPath, updated, "utf8");

  if (flags.entitlements && fs.existsSync(flags.entitlements)) {
    const entSrc = fs.readFileSync(flags.entitlements, "utf8");
    const entNext = entSrc.replace(
      /(<key>aps-environment<\/key>\s*<string>)development(<\/string>)/,
      "$1production$2",
    );
    if (entNext !== entSrc) {
      fs.writeFileSync(flags.entitlements, entNext, "utf8");
    }
  }
  console.error(`[asc] Patched ${pbxprojPath} (${signingStyle}, team=${teamId})`);
}

function cmdWriteExportOptions(flags) {
  const outPath = flags.out;
  const teamId = flags["team-id"];
  const signingStyle = flags["signing-style"] ?? "automatic";
  const destination = flags.destination ?? "upload";
  const manifest = flags.manifest ? JSON.parse(fs.readFileSync(flags.manifest, "utf8")) : {};

  if (!outPath || !teamId) {
    throw new Error("write-export-options requires --out and --team-id.");
  }

  const extraEntries = [];
  if (signingStyle === "manual") {
    const profileDict = Object.entries(manifest)
      .map(
        ([bundleId, info]) =>
          `    <key>${escapeXml(bundleId)}</key>\n    <string>${escapeXml(info.name)}</string>`,
      )
      .join("\n");
    extraEntries.push(
      `  <key>signingCertificate</key>\n  <string>Apple Distribution</string>`,
      `  <key>provisioningProfiles</key>\n  <dict>\n${profileDict}\n  </dict>`,
    );
  }

  const plist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>destination</key>",
    `  <string>${escapeXml(destination)}</string>`,
    "  <key>method</key>",
    "  <string>app-store-connect</string>",
    "  <key>signingStyle</key>",
    `  <string>${escapeXml(signingStyle)}</string>`,
    "  <key>teamID</key>",
    `  <string>${escapeXml(teamId)}</string>`,
    "  <key>uploadSymbols</key>",
    "  <true/>",
    ...extraEntries,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, plist, "utf8");
  console.error(`[asc] Wrote ExportOptions.plist to ${outPath} (${signingStyle}, ${destination})`);
}

const { command, flags } = parseArgs(process.argv.slice(2));
switch (command) {
  case "next-build-number":
    await cmdNextBuildNumber(flags);
    break;
  case "sync-profiles":
    await cmdSyncProfiles(flags);
    break;
  case "patch-pbxproj":
    cmdPatchPbxproj(flags);
    break;
  case "write-export-options":
    cmdWriteExportOptions(flags);
    break;
  default:
    throw new Error(
      `Unknown command "${command ?? ""}". Expected one of: next-build-number, sync-profiles, patch-pbxproj, write-export-options.`,
    );
}
