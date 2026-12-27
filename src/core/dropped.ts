// FM8 to FS1R, by Wouter van Nifterick
/** The presets among what was dropped or chosen: files, whole folders, and zips of them. */

import { readZipEntries } from "../converter/synp/zip";

export interface PresetFile {
  /** With its folders, by "/". */
  path: string;
  bytes: Uint8Array;
}

export interface Found {
  presets: PresetFile[];
  /** What was there and is no FM8 preset, by file name. */
  others: string[];
  /** The folder or zip they came in, where there was one. */
  title: string | null;
}

interface PathFile {
  path: string;
  file: File;
}

const ZIP_LIMITS = { files: 20000, bytes: 512 * 1024 * 1024 };
/** FM8's presets are some 10 kB; nothing of this size is one. */
const PRESET_BYTES = 8 * 1024 * 1024;
const isPreset = (path: string): boolean => /\.nfm8$/i.test(path);
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** Has to be called while the drop's event runs: the browser forgets the items after it. */
export function filesOfDrop(transfer: DataTransfer): Promise<PathFile[]> {
  const entries = [...transfer.items].map((item) => (item.kind === "file" ? item.webkitGetAsEntry() : null)).filter((entry) => entry !== null);
  if (entries.length === 0) return Promise.resolve([...transfer.files].map((file) => ({ path: file.name, file })));
  return Promise.all(entries.map((entry) => walk(entry, ""))).then((found) => found.flat());
}

async function walk(entry: FileSystemEntry, folder: string): Promise<PathFile[]> {
  const path = folder + entry.name;
  if (entry.isFile) return [{ path, file: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) }];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const found: PathFile[] = [];
  // A folder is read a hundred at a time, until nothing comes.
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (some.length === 0) return found;
    for (const one of some) found.push(...(await walk(one, `${path}/`)));
  }
}

export const filesOfInput = (files: Iterable<File>): PathFile[] => [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));

export async function presetsOf(files: readonly PathFile[]): Promise<Found> {
  const presets: PresetFile[] = [];
  const others: string[] = [];
  let title: string | null = null;
  for (const { path, file } of files) {
    if (path.includes("/")) title ??= path.slice(0, path.indexOf("/"));
    if (isPreset(path) && file.size <= PRESET_BYTES) presets.push({ path, bytes: new Uint8Array(await file.arrayBuffer()) });
    else if (/\.zip$/i.test(path)) {
      title ??= nameOf(path).replace(/\.zip$/i, "");
      try {
        const inside = (await readZipEntries(new Uint8Array(await file.arrayBuffer()), ZIP_LIMITS)).filter(({ name }) => isPreset(name) && !/(^|\/)(__MACOSX|\._)/.test(name));
        if (inside.length === 0) others.push(nameOf(path));
        presets.push(...inside.map(({ name, data }) => ({ path: name, bytes: data })));
      } catch {
        others.push(nameOf(path));
      }
    } else if (!/(^|\/)(\.|Thumbs\.db$|desktop\.ini$)/i.test(path)) others.push(nameOf(path));
  }
  return { presets, others, title };
}
