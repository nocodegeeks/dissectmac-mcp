export type FileType =
  | 'video'
  | 'image'
  | 'audio'
  | 'archive'
  | 'document'
  | 'code'
  | 'app'
  | 'disk-image'
  | 'other'

// Ported from dissectmac-app/src/shared/types.ts (FILE_TYPE_EXTENSIONS). The app's
// 'developer' list is 'code' here and its disk-image extensions are split out of 'archive'.
// 'audio' and 'app' have no counterpart in the app's map and are added for the CLI.
const EXTENSIONS: Record<Exclude<FileType, 'other'>, string[]> = {
  video: ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', 'm2ts', 'mts', 'vob', 'ts', '3gp', '3g2', 'f4v', 'ogv', 'divx', 'xvid', 'rm', 'rmvb', 'asf', 'dv', 'mxf', 'r3d', 'prores', 'braw', 'cine', 'arri'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'svg', 'webp', 'ico', 'tiff', 'tif', 'heic', 'heif', 'avif', 'jxl', 'raw', 'cr2', 'cr3', 'nef', 'arw', 'orf', 'dng', 'rw2', 'pef', 'srw', 'raf', 'erf', 'mrw', 'dcr', 'x3f', 'psd', 'psb', 'ai', 'eps', 'xcf', 'kra', 'cdr', 'indd', 'indt', 'sketch', 'fig', 'xd', 'exr', 'hdr', 'dpx', 'cin'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'aiff', 'aif', 'ogg', 'opus', 'wma', 'caf'],
  document: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'rtf', 'odt', 'ods', 'odp', 'odg', 'pages', 'numbers', 'keynote', 'key', 'epub', 'mobi', 'azw', 'azw3', 'fb2', 'djvu', 'cbz', 'csv', 'tsv', 'ics', 'vcf', 'eml', 'msg', 'tex', 'latex', 'bib', 'sty', 'org', 'rst', 'asciidoc', 'adoc'],
  code: ['js', 'ts', 'jsx', 'tsx', 'mjs', 'cjs', 'py', 'pyw', 'pyx', 'pyi', 'ipynb', 'java', 'kt', 'kts', 'scala', 'groovy', 'gradle', 'c', 'cpp', 'cc', 'cxx', 'h', 'hpp', 'hxx', 'm', 'mm', 'go', 'rs', 'swift', 'dart', 'v', 'zig', 'nim', 'rb', 'erb', 'rake', 'gemspec', 'php', 'lua', 'pl', 'pm', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'psql', 'plsql', 'graphql', 'gql', 'json', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'xml', 'html', 'htm', 'xhtml', 'plist', 'wxml', 'css', 'scss', 'sass', 'less', 'styl', 'stylus', 'vue', 'svelte', 'astro', 'mdx', 'wasm', 'wat', 'dll', 'so', 'dylib', 'a', 'o', 'lock', 'log', 'env', 'gitignore', 'dockerignore', 'makefile', 'cmake', 'ninja', 'meson'],
  'disk-image': ['dmg', 'iso', 'img', 'vhd', 'vhdx', 'vmdk', 'vdi'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'rar', '7z', 'bz2', 'xz', 'lz', 'lz4', 'zst', 'zstd', 'lzma', 'lzo', 'pkg', 'deb', 'rpm', 'apk', 'msi', 'appimage', 'flatpak', 'cab', 'wim', 'swm', 'esd', 'sit', 'sitx', 'sea', 'hqx', 'bin', 'cue', 'jar', 'war', 'ear', 'aar', 'whl', 'egg', 'gem', 'nupkg'],
  app: ['app'],
}

const BY_EXTENSION = new Map<string, FileType>()
for (const [type, exts] of Object.entries(EXTENSIONS)) {
  for (const ext of exts) if (!BY_EXTENSION.has(ext)) BY_EXTENSION.set(ext, type as FileType)
}

export function fileTypeOf(name: string): FileType {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return 'other'
  return BY_EXTENSION.get(name.slice(dot + 1).toLowerCase()) ?? 'other'
}
