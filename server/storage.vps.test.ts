import { createHash } from "node:crypto";
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { env, mount } = vi.hoisted(() => ({
  env: { isProduction: true, storageProvider: "vps-private" },
  mount: vi.fn(),
}));
vi.mock("./_core/env", () => ({ ENV: env }));
vi.mock("./storage.vpsMount", () => ({ verifiedVpsMount: mount }));
import {
  assertDownloadBinding, getStorageBinding, readPrivateVpsUpload,
  resolveStorageProvider, storageDeleteBound, storageGet, storagePut,
} from "./storage";

const key = "7/synthetic-document.pdf";
const data = Buffer.from("%PDF-1.7\nSynthetic\n%%EOF");
const hash = createHash("sha256").update(key).digest("hex");
let fixture: string, volume: string, object: string;
function file() {
  return { ...getStorageBinding(), userId: 7, fileKey: key, fileSize: data.length };
}
beforeEach(async () => {
  env.storageProvider = "vps-private";
  env.isProduction = true;
  for (const [name, value] of Object.entries({
    IRB_HOST: "vps", IRB_SYNTHETIC_PILOT: "true", ALLOW_LOCAL_STORAGE: "false",
    UPLOAD_SCAN_REQUIRED: "true", IRB_ISSUANCE_ENABLED: "false", PUBLIC_REGISTRY_ENABLED: "false",
  })) vi.stubEnv(name, value);
  fixture = await mkdtemp(join(tmpdir(), "irb-private-fixture-"));
  volume = join(fixture, "volume");
  await mkdir(volume, { mode: 0o700 });
  object = join(volume, hash);
  mount.mockReset().mockReturnValue(volume);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(fixture, { recursive: true, force: true });
});

describe("private VPS volume for the synthetic pilot", () => {
  it.each([
    ["IRB_HOST", "render"], ["IRB_SYNTHETIC_PILOT", ""], ["ALLOW_LOCAL_STORAGE", "true"],
    ["UPLOAD_SCAN_REQUIRED", "false"], ["IRB_ISSUANCE_ENABLED", "true"], ["PUBLIC_REGISTRY_ENABLED", "true"],
  ])("refuses incompatible %s before touching storage", async (name, value) => {
    vi.stubEnv(name, value);
    await expect(storagePut(key, data)).rejects.toThrow("disabled");
    expect(mount).not.toHaveBeenCalled();
  });

  it("never selects the pilot automatically, in development, or on an unverified mount", async () => {
    env.isProduction = false;
    expect(resolveStorageProvider).toThrow("disabled");
    env.isProduction = true;
    env.storageProvider = "auto";
    expect(resolveStorageProvider).toThrow("not configured");
    env.storageProvider = "vps-private";
    mount.mockImplementation(() => { throw new Error("no mount"); });
    await expect(storagePut(key, data)).rejects.toThrow("no mount");
    expect(await readdir(volume)).toEqual([]);
  });

  it("publishes a complete private object once, discloses no URL and checks ownership and size", async () => {
    const row = file();
    expect(() => assertDownloadBinding({})).toThrow();
    expect(row.storageOrigin).not.toContain(volume);
    await expect(storagePut(key, data)).resolves.toEqual({ key, url: "" });
    expect(await readdir(volume)).toEqual([".volume-id", hash]);
    expect((await stat(object)).mode & 0o777).toBe(0o600);
    expect((await stat(join(volume, ".volume-id"))).mode & 0o777).toBe(0o600);
    await expect(storageGet(key)).rejects.toThrow("no download URL");
    await expect(storagePut(key, "changed")).rejects.toMatchObject({ code: "EEXIST" });
    await expect(readPrivateVpsUpload(row)).resolves.toEqual(data);
    await expect(readPrivateVpsUpload({ ...row, userId: 8 })).rejects.toThrow();
    await expect(readPrivateVpsUpload({ ...row, fileSize: 1 })).rejects.toThrow();
    await chmod(object, 0o644);
    await expect(readPrivateVpsUpload(row)).rejects.toThrow();
  });

  it("does not follow object or volume identity symlinks, or delete a hard-linked file", async () => {
    const row = file();
    const other = join(fixture, "other");
    await writeFile(other, data, { mode: 0o600 });
    for (const create of [symlink, link]) {
      await create(other, object);
      await expect(readPrivateVpsUpload(row)).rejects.toThrow();
      await expect(storageDeleteBound(row, key)).rejects.toThrow();
      await unlink(object);
    }
    await unlink(join(volume, ".volume-id"));
    await symlink(other, join(volume, ".volume-id"));
    await expect(storagePut(key, data)).rejects.toThrow();
    expect(await readFile(other)).toEqual(data);
  });

  it("rejects traversal, certificate keys, oversize and empty writes", async () => {
    for (const scope of ["7/../escape", "7/.hidden", "7/dir/nested", "certificates/a.html"]) {
      await expect(storagePut(scope, data)).rejects.toThrow();
    }
    await expect(storagePut(key, "")).rejects.toThrow();
    await expect(storagePut(key, Buffer.alloc(15 * 1024 * 1024 + 1))).rejects.toThrow();
    expect(await readdir(volume)).toEqual([".volume-id"]);
  });

  it("binds both reads and deletions to the original volume across replacement", async () => {
    const row = file();
    await storagePut(key, data);
    await rename(volume, join(fixture, "original"));
    await mkdir(volume, { mode: 0o700 });
    await storagePut(key, data);
    expect(getStorageBinding().storageBucket).not.toEqual(row.storageBucket);
    await expect(readPrivateVpsUpload(row)).rejects.toThrow();
    await expect(storageDeleteBound(row, key)).rejects.toMatchObject({ code: "binding_changed" });
    expect(await readFile(object)).toEqual(data);
    await unlink(join(volume, ".volume-id"));
    expect(getStorageBinding).toThrow();
  });

  it("resolves concurrent create collisions and deletes only the selected object idempotently", async () => {
    const binding = getStorageBinding();
    const results = await Promise.allSettled([storagePut(key, data), storagePut(key, data)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await readFile(object)).toEqual(data);
    const second = "7/keep.pdf";
    await storagePut(second, data);
    await storageDeleteBound(binding, key);
    await storageDeleteBound(binding, key);
    await expect(readFile(object)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readPrivateVpsUpload({ ...file(), fileKey: second })).resolves.toEqual(data);
  });

  it.each([true, false])("cleans a crashed reservation with publication=%s", async published => {
    const binding = getStorageBinding();
    await writeFile(object + ".pending", data, { mode: 0o600 });
    if (published) await link(object + ".pending", object);
    await expect(readPrivateVpsUpload(file())).rejects.toThrow();
    await storageDeleteBound(binding, key);
    expect(await readdir(volume)).toEqual([".volume-id"]);
  });
});
