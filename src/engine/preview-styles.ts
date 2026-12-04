const selectors = ['body', 'h1', 'p', 'img'] as const;
type Selector = typeof selectors[number];

const alignments = ['left', 'center', 'right', 'start', 'end'] as const;
type Alignment = typeof alignments[number];
const colors = /^(#[\da-f]{3}|#[\da-f]{6}|black|white|transparent|navy|teal|maroon|gray|grey|red|green|blue)$/i;
const properties = {
  color: { key: 'color', accepts: (value: string) => colors.test(value) },
  'background-color': { key: 'backgroundColor', accepts: (value: string) => colors.test(value) },
  'font-size': { key: 'fontSize', accepts: (value: string) => /^(?:[89]|[1-3]\d|4[0-8])px$/.test(value) },
  'font-weight': { key: 'fontWeight', accepts: (value: string) => /^(?:normal|bold|[1-9]00)$/.test(value) },
  'text-align': { key: 'textAlign', accepts: (value: string) => alignments.includes(value as Alignment) },
  'border-radius': { key: 'borderRadius', accepts: (value: string) => /^(?:0|(?:\d|1\d|2[0-4])px)$/.test(value) },
} as const;

type Property = (typeof properties)[keyof typeof properties]['key'];
type Style = Partial<Record<Exclude<Property, 'textAlign'>, string>> & { textAlign?: Alignment };
export type PreviewStyles = Partial<Record<Selector, Style>>;

export function parsePreviewStyles(body: string): PreviewStyles {
  const clean = body.trim().replace(/\/\*[\s\S]*?\*\//g, '').trim();
  if (!clean) return {};
  const rules = clean.split('}');
  if (rules.pop()?.trim()) throw new Error('Stylesheet has an incomplete rule.');
  const styles: PreviewStyles = {};
  for (const rule of rules) {
    const match = /^\s*([a-z0-9]+)\s*\{([^{}]*)$/i.exec(rule);
    if (!match) throw new Error('Stylesheet uses unsupported CSS syntax.');
    const selector = match[1].toLowerCase() as Selector;
    if (!selectors.includes(selector)) throw new Error(`Unsupported CSS selector: ${selector}`);
    const style = styles[selector] ??= {};
    for (const declaration of match[2].split(';')) {
      if (!declaration.trim()) continue;
      const [name, rawValue, ...extra] = declaration.split(':');
      const property = name.trim().toLowerCase();
      const value = rawValue?.trim().toLowerCase() ?? '';
      if (!Object.hasOwn(properties, property)) throw new Error(`Unsupported CSS property: ${property.slice(0, 60)}`);
      const allowed = properties[property as keyof typeof properties];
      if (extra.length || !allowed.accepts(value)) throw new Error(`Unsupported value for CSS ${property}.`);
      if (allowed.key === 'textAlign') style.textAlign = value as Alignment;
      else style[allowed.key] = value;
    }
  }
  return styles;
}

export function mergePreviewStyles(current: PreviewStyles, next: PreviewStyles): PreviewStyles {
  const combined = { ...current };
  for (const selector of selectors) {
    if (next[selector]) combined[selector] = { ...current[selector], ...next[selector] };
  }
  return combined;
}
