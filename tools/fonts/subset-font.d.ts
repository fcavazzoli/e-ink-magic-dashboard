// Types of the options of `subset-font` 2.10.0 that tools/fonts/subset.ts uses. The package
// has no types of its own.
declare module 'subset-font' {
  type Options = {
    targetFormat?: 'sfnt' | 'truetype' | 'woff' | 'woff2';
    notdefOutline?: boolean;
  };
  export default function subsetFont(buffer: Uint8Array, text: string, options?: Options): Promise<Uint8Array>;
}
