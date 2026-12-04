const string = { type: 'string', minLength: 1, maxLength: 2000 };
const list = (items, maxItems = 20) => ({ type: 'array', items, maxItems });
const record = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const choice = (...values) => ({ enum: values });
const finding = record({
  title: string, description: string, paths: list(string, 8), evidence: string,
  status: choice('observed', 'inferred'),
});
export const analysisSchema = record({
  summary: string,
  technologies: list(record({ name: string, description: string, status: choice('observed', 'inferred'), paths: list(string, 8) })),
  architecture: string,
  relationships: list(record({ from: string, to: string, label: string, paths: list(string, 4) }), 10),
  modules: list(finding), quality: list(finding), security: list(finding),
  testing: list(finding), documentation: list(finding), maintainability: list(finding), performance: list(finding),
  recommendations: list(record({
    title: string, description: string, priority: choice('high', 'medium', 'low'),
    paths: list(string, 8), evidence: string, improvement: string, confidence: choice('high', 'medium', 'low'),
  }), 12),
});

export const reportSchema = record({
  version: { enum: [1] },
  repository: { type: 'object' },
  analysis: analysisSchema,
  tree: list(string, 2000),
  analyzedPaths: list(string, 100),
  coverage: record({
    discovered: { type: 'integer' }, selected: { type: 'integer' }, analyzed: { type: 'integer' },
    skipped: { type: 'integer' }, failed: { type: 'integer' }, treeTruncated: { type: 'boolean' },
    partial: { type: 'boolean' },
  }),
  limitations: list(string),
  review: { enum: ['ai', 'schema-only'] },
});

export function conforms(schema, value) {
  if (schema.enum) return schema.enum.includes(value);
  if (schema.type === 'string') return typeof value === 'string' && value.trim().length >= schema.minLength && value.length <= schema.maxLength;
  if (schema.type === 'boolean') return typeof value === 'boolean';
  if (schema.type === 'integer') return Number.isSafeInteger(value) && value >= 0;
  if (schema.type === 'array') return Array.isArray(value) && value.length <= schema.maxItems && value.every(item => conforms(schema.items, item));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!schema.properties) return true;
  return Object.keys(value).length === schema.required.length &&
    schema.required.every(key => Object.hasOwn(value, key) && conforms(schema.properties[key], value[key]));
}

