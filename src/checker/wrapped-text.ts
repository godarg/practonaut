/** Excalidraw stores a bound text twice: `originalText` is the content (the label), `text` the
 * same content wrapped to its container. Wrapping inserts a line feed or turns a space into one,
 * so a label at the 4,096-character limit has a longer `text` (the pinned engine wraps 4,096 × "中"
 * in a 180 px step into 4,915 characters, 819 of them line feeds). The wrapped form is therefore
 * bounded like the content once its line feeds are removed, and its line feeds on their own; the
 * content limit itself does not change. `length` is the reader's own unit (code points or UTF-16). */
export const WRAPPED_TEXT_LIMIT = 4096;
export function wrappedTextFits(text: string, length: (value: string) => number): boolean {
  const content = text.replaceAll("\n", "");
  return text.length - content.length <= WRAPPED_TEXT_LIMIT && length(content) <= WRAPPED_TEXT_LIMIT;
}
