/** Win32 reserves device names even with an extension, e.g. NUL.txt or LPT¹.md. */
export function isWindowsDeviceName(name: string): boolean {
  return /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(name);
}
