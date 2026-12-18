/** A JSON Schema that describes a sample value: its types, and which object keys are present. */
export function inferSchema(value: unknown, depth = 0): Record<string, unknown> {
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) {
    if (depth > 6 || value.length === 0) return { type: 'array' };
    // Items are described by the first one; a list of mixed shapes is better written by hand.
    return { type: 'array', items: inferSchema(value[0], depth + 1) };
  }
  switch (typeof value) {
    case 'string':
      return { type: 'string' };
    case 'boolean':
      return { type: 'boolean' };
    case 'number':
      return { type: Number.isInteger(value) ? 'integer' : 'number' };
    case 'object': {
      const obj = value as Record<string, unknown>;
      if (depth > 6) return { type: 'object' };
      const keys = Object.keys(obj);
      return {
        type: 'object',
        required: keys,
        properties: Object.fromEntries(keys.map((k) => [k, inferSchema(obj[k], depth + 1)])),
      };
    }
    default:
      return {};
  }
}
