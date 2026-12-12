import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createDecipheriv, pbkdf2Sync } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const execFileAsync = promisify(execFile);

const SQLITE = "/usr/bin/sqlite3";
const APP_SUPPORT = path.join(os.homedir(), "Library", "Application Support");
const ICLOUD_HOST_PATTERN = "%icloud.com";
const FIELD_SEPARATOR = "\x1f";

export interface ExtractedCookies {
  header: string;
  source: string;
}

interface ChromiumBrowser {
  name: string;
  dataDir: string;
  keychainService: string;
}

const CHROMIUM_BROWSERS: ChromiumBrowser[] = [
  { name: "Chrome", dataDir: "Google/Chrome", keychainService: "Chrome Safe Storage" },
  { name: "Brave", dataDir: "BraveSoftware/Brave-Browser", keychainService: "Brave Safe Storage" },
  { name: "Edge", dataDir: "Microsoft Edge", keychainService: "Microsoft Edge Safe Storage" },
  { name: "Arc", dataDir: "Arc/User Data", keychainService: "Arc Safe Storage" },
  { name: "Chromium", dataDir: "Chromium", keychainService: "Chromium Safe Storage" },
];

/**
 * Extracts the iCloud session cookies from the local browsers' cookie stores.
 * Firefox is tried first because its store is plaintext; Chromium-family
 * browsers require a Keychain lookup (macOS may prompt once for
 * "Safe Storage" access). Returns null when no iCloud session is found.
 */
export async function extractICloudCookies(): Promise<ExtractedCookies | null> {
  const firefox = await extractFromFirefox().catch(() => null);
  if (firefox) return { header: firefox, source: "Firefox" };

  for (const browser of CHROMIUM_BROWSERS) {
    const header = await extractFromChromium(browser).catch(() => null);
    if (header) return { header, source: browser.name };
  }

  return null;
}

async function extractFromFirefox(): Promise<string | null> {
  const profilesDir = path.join(APP_SUPPORT, "Firefox", "Profiles");
  if (!existsSync(profilesDir)) return null;

  const profiles = await readdir(profilesDir);
  for (const profile of profiles) {
    const dbPath = path.join(profilesDir, profile, "cookies.sqlite");
    if (!existsSync(dbPath)) continue;
    const header = await queryCookies(
      dbPath,
      `SELECT name || '=' || value FROM moz_cookies WHERE host LIKE '${ICLOUD_HOST_PATTERN}'`,
    );
    if (header) return header;
  }
  return null;
}

async function extractFromChromium(browser: ChromiumBrowser): Promise<string | null> {
  const root = path.join(APP_SUPPORT, browser.dataDir);
  if (!existsSync(root)) return null;

  const entries = await readdir(root);
  const profiles = entries.filter((e) => e === "Default" || e.startsWith("Profile "));
  const dbPaths = profiles
    .flatMap((p) => [path.join(root, p, "Network", "Cookies"), path.join(root, p, "Cookies")])
    .filter(existsSync);
  if (dbPaths.length === 0) return null;

  const { stdout: keychainPassword } = await execFileAsync("security", [
    "find-generic-password",
    "-w",
    "-s",
    browser.keychainService,
  ]);
  const key = pbkdf2Sync(keychainPassword.trim(), "saltysalt", 1003, 16, "sha1");

  for (const dbPath of dbPaths) {
    const rows = await queryRawCookies(
      dbPath,
      `SELECT name, hex(encrypted_value) FROM cookies WHERE host_key LIKE '${ICLOUD_HOST_PATTERN}' AND length(encrypted_value) > 0`,
    );
    const pairs: string[] = [];
    for (const [name, hexBlob] of rows) {
      const value = decryptChromiumValue(key, Buffer.from(hexBlob, "hex"));
      if (value) pairs.push(`${name}=${value}`);
    }
    if (pairs.length > 0) return dedupeJoin(pairs);
  }
  return null;
}

/** Decrypts a Chromium `encrypted_value` blob ("v10" AES-128-CBC, IV = 16 spaces). */
export function decryptChromiumValue(key: Buffer, blob: Buffer): string | null {
  const tag = blob.subarray(0, 3).toString("utf8");
  if (tag !== "v10" && tag !== "v11") return null;
  try {
    const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20));
    let plain = Buffer.concat([decipher.update(blob.subarray(3)), decipher.final()]);
    // Chrome >= 80 prepends a 32-byte SHA-256 of the host key
    if (plain.length > 32) plain = plain.subarray(32);
    return plain.toString("utf8").replace(/\0+$/, "");
  } catch {
    return null;
  }
}

// sqlite3 CLI: the cookie DB is locked while the browser runs, so always copy it first
async function queryCookies(dbPath: string, sql: string): Promise<string | null> {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "brume-cookies-"));
  try {
    const copy = path.join(tmp, "db");
    await copyFile(dbPath, copy);
    const { stdout } = await execFileAsync(SQLITE, ["-noheader", copy, sql]);
    const lines = stdout.split("\n").filter((l) => l.trim().length > 0);
    return dedupeJoin(lines);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function queryRawCookies(dbPath: string, sql: string): Promise<[string, string][]> {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "brume-cookies-"));
  try {
    const copy = path.join(tmp, "db");
    await copyFile(dbPath, copy);
    const { stdout } = await execFileAsync(SQLITE, ["-noheader", "-separator", FIELD_SEPARATOR, copy, sql]);
    return stdout
      .split("\n")
      .filter((l) => l.includes(FIELD_SEPARATOR))
      .map((l) => l.split(FIELD_SEPARATOR) as [string, string]);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

function dedupeJoin(pairs: string[]): string | null {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const pair of pairs) {
    const name = pair.slice(0, pair.indexOf("="));
    if (seen.has(name)) continue;
    seen.add(name);
    result.push(pair);
  }
  return result.length > 0 ? result.join("; ") : null;
}
