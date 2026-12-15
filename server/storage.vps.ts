import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, constants, fsyncSync, fstatSync, openSync, readFileSync, readdirSync, writeFileSync,
  type Stats,
} from "node:fs";
import { link, lstat, open, unlink } from "node:fs/promises";
import { ENV } from "./_core/env";
import { verifiedVpsMount } from "./storage.vpsMount";

const MAX_BYTES = 15 * 1024 * 1024;
const READ = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

export function assertPrivateVpsPilot() {
  if (ENV.storageProvider !== "vps-private" || !ENV.isProduction || process.env.IRB_HOST !== "vps" ||
      process.env.IRB_SYNTHETIC_PILOT !== "true" || process.env.ALLOW_LOCAL_STORAGE !== "false" ||
      process.env.UPLOAD_SCAN_REQUIRED !== "true" || process.env.IRB_ISSUANCE_ENABLED === "true" ||
      process.env.PUBLIC_REGISTRY_ENABLED === "true") {
    throw new Error("Private pilot storage is disabled");
  }
}

function privateFile(stat: Stats, links = 1) {
  if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o7777) !== 0o600 || stat.nlink !== links) {
    throw new Error("Invalid private object");
  }
}

// Keep the public volume identity with the data across restarts and restores.
// A replacement mount at the same path cannot inherit old read/deletion jobs.
// Only an empty mounted volume may initialize a new identity.
function volumeId(root: string): string {
  const marker = root + "/.volume-id";
  try {
    const fd = openSync(marker, READ);
    try {
      const stat = fstatSync(fd);
      privateFile(stat);
      if (stat.size !== 36) throw new Error("Invalid private volume identifier");
      const id = readFileSync(fd, "utf8");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
        throw new Error("Invalid private volume identifier");
      }
      return id;
    } finally { closeSync(fd); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || readdirSync(root).length) throw error;
    const id = randomUUID();
    writeFileSync(marker, id, { flag: "wx", mode: 0o600, flush: true });
    const dir = openSync(root, READ | constants.O_DIRECTORY);
    try { fsyncSync(dir); } finally { closeSync(dir); }
    return id;
  }
}

export function privateVpsVolume() {
  assertPrivateVpsPilot();
  const root = verifiedVpsMount();
  const binding = { storageOrigin: "vps-private://synthetic", storageBucket: volumeId(root) };
  // No client-supplied path components, extensions or subdirectories.
  function objectPath(key: string) {
    if (!/^[1-9][0-9]*\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(key)) throw new Error("Invalid private upload key");
    return root + "/" + createHash("sha256").update(key).digest("hex");
  }

  async function syncDirectory() {
    const dir = await open(root, READ | constants.O_DIRECTORY);
    try { await dir.sync(); } finally { await dir.close(); }
  }

  return {
    binding,
    async put(key: string, data: Buffer | Uint8Array | string) {
      const target = objectPath(key);
      const pending = target + ".pending";
      const length = Buffer.byteLength(data);
      if (!length || length > MAX_BYTES) throw new Error("Invalid upload size");
      const fd = await open(pending, "wx", 0o600);
      try {
        try {
          await fd.writeFile(data);
          await fd.sync();
        } finally { await fd.close(); }
        // link(2) publishes complete bytes without replacing any existing entry.
        await link(pending, target);
      } finally {
        await unlink(pending);
        await syncDirectory();
      }
    },
    async read(key: string, expectedSize: number) {
      const fd = await open(objectPath(key), READ);
      try {
        const stat = await fd.stat();
        privateFile(stat);
        if (stat.size !== expectedSize || stat.size < 1 || stat.size > MAX_BYTES) throw new Error("Invalid private upload size");
        const bytes = await fd.readFile();
        if (bytes.length !== expectedSize) throw new Error("Incomplete private upload");
        return bytes;
      } finally { await fd.close(); }
    },
    async remove(key: string) {
      const target = objectPath(key);
      // The existing cleanup reservation can outlive a crash either side of link().
      const pending = target + ".pending";
      const inspect = (name: string) => lstat(name).catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      const temp = await inspect(pending);
      if (temp) {
        const final = await inspect(target);
        privateFile(temp, final?.ino === temp.ino && final.dev === temp.dev ? 2 : 1);
        await unlink(pending);
      }
      const file = await inspect(target);
      if (file) {
        privateFile(file);
        await unlink(target);
      }
      await syncDirectory();
    },
  };
}
