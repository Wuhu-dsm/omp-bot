import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync,
} from "node:fs";

export function folder(root: string) {
  const stat = lstatSync(root, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || stat.uid !== process.getuid!() || stat.mode & 0o077 || realpathSync(root) !== root)
    throw Error("read_only");
  return true;
}

export function checkedFile(file: string, publish = false, limit = 65536) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid!() || stat.nlink !== 1 || stat.size > limit ||
        (!publish && stat.mode & 0o077)) throw Error("read_only");
    if (publish) { fchmodSync(fd, 0o600); fsyncSync(fd); }
    else return readFileSync(fd);
  } finally { closeSync(fd); }
}
