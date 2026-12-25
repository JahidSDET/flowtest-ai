/** Reads the text of a .env file. Nothing is run or expanded: a value is only ever text. */
export function parseEnvFile(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*[=:]\s*(.*)$/.exec(raw);
    if (!m) continue;
    let value = (m[2] ?? '').trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      // Find the closing quote, skipping a backslash-escaped one inside double quotes.
      let end = 1;
      while (end < value.length && value[end] !== quote)
        end += quote === '"' && value[end] === '\\' ? 2 : 1;
      if (end < value.length) {
        value = value.slice(1, end);
        if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\"/g, '"');
        out.set(m[1]!, value);
        continue;
      }
    }
    // Unquoted: a " #" starts a comment.
    value = value.replace(/\s+#.*$/, '').trim();
    out.set(m[1]!, value);
  }
  return out;
}

/** Names that usually hold a password or key, so the value is stored encrypted by default. */
export const looksSecret = (name: string) =>
  /(PASS|PWD|TOKEN|SECRET|KEY|CREDENTIAL|AUTH|COOKIE|SESSION|PRIVATE)/i.test(name);
