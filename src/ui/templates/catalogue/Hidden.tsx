/** Hidden inputs that keep query or form values, e.g. the bot or the import id. */
export function Hidden({ values }: { values?: Record<string, string> }) {
  return Object.entries(values ?? {}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);
}