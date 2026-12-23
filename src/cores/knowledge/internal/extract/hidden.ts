// Leaf module (the extraction child runs it with plain node): no imports.
// Finds text marked as "Hidden" in Word (`w:vanish`), which mammoth reads as any other text (KNO-D3). It reads the XML
// of the parts as text: enough to warn, and nothing is taken out of the document because of it.

/** Whether run properties hide the text; null when they do not say. */
function vanish(properties: string): boolean | null {
  const attributes = /<w:vanish\b([^>]*)>/.exec(properties)?.[1];
  return attributes === undefined ? null : !/w:val=["'](?:0|false|off)["']/.test(attributes);
}

/** The ids of the styles that hide their text themselves, from the styles part. One that only inherits it is not followed. */
export function hiddenStyles(stylesXml: string): Set<string> {
  const ids = new Set<string>();
  for (const style of stylesXml.split(/<w:style\s/).slice(1)) {
    const id = /w:styleId=["']([^"']*)["']/.exec(style)?.[1];
    if (id !== undefined && vanish(style) === true) ids.add(id);
  }
  return ids;
}

/** Whether a part with a body has a run with visible characters that is hidden by itself, by its style or by its paragraph's. */
export function hasHiddenText(bodyXml: string, styles: ReadonlySet<string>): boolean {
  if (styles.size === 0 && !bodyXml.includes("<w:vanish")) return false;
  const usesHidden = (xml: string, element: RegExp) => styles.has(element.exec(xml)?.[1] ?? "");
  return bodyXml.split(/<w:p[\s>]/).some((paragraph) => {
    const [head = "", ...runs] = paragraph.split(/<w:r[\s>]/);
    const hiddenParagraph = usesHidden(head, /<w:pStyle\s[^>]*w:val=["']([^"']*)["']/);
    return runs.some((rest) => {
      const [run = ""] = rest.split("</w:r>", 1);
      // Field codes (`w:instrText`) are often hidden and never extracted: only `w:t` counts.
      if (!/<w:t(?:\s[^>]*)?>[^<]*[^<\s]/.test(run)) return false;
      // Up to the properties the run had before a tracked change, if it keeps them.
      const [properties = ""] = run.split(/<\/w:rPr>|<w:rPrChange\b/, 1);
      return vanish(properties) ?? (hiddenParagraph || usesHidden(properties, /<w:rStyle\s[^>]*w:val=["']([^"']*)["']/));
    });
  });
}
