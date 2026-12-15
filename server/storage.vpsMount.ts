// The image runs as node on a read-only root. An ordinary directory in that
// image, a tmpfs, or a symlink to another mount must never pass as the volume.
import { accessSync, constants, lstatSync, readFileSync, realpathSync } from "node:fs";

const ROOT = "/app/private-objects";

export function verifiedVpsMount(): string {
  const mount = readFileSync("/proc/self/mountinfo", "utf8").split("\n")
    .map(line => line.split(" ")).filter(fields => fields[4] === ROOT);
  if (mount.length !== 1 || !mount[0][5].split(",").includes("rw") ||
      !["ext4", "xfs", "btrfs", "zfs"].includes(mount[0][mount[0].indexOf("-") + 1])) {
    throw new Error("Private object volume is not mounted");
  }
  const root = lstatSync(ROOT);
  if (!root.isDirectory() || root.uid !== 1000 || root.uid !== process.getuid?.() ||
      (root.mode & 0o7777) !== 0o700 || realpathSync(ROOT) !== ROOT) {
    throw new Error("Invalid private volume permissions");
  }
  accessSync(ROOT, constants.R_OK | constants.W_OK | constants.X_OK);
  return ROOT;
}
