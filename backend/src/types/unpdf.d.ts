/** The parts of unpdf we use (its own types need moduleResolution "bundler"). */
declare module 'unpdf' {
  export function getDocumentProxy(data: Uint8Array): Promise<unknown>;
  export function extractText(pdf: unknown, options: { mergePages: false }): Promise<{ totalPages: number; text: string[] }>;
}
