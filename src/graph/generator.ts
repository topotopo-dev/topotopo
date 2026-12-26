// Generator inputs are editor metadata. A graph still cooks from ordinary, complete vars. The
// inspector can keep its own sparse overrides and reapply them to new defaults without editing the graph.
import type { GraphSpec } from './types.ts';

interface Presentation { label?: string; desc?: string }
type Scalar = Presentation & (
  | { type: 'int' | 'float'; min?: number; max?: number; step?: number }
  | { type: 'enum'; options: string[] }
  | { type: 'bool' | 'color' | 'string' | 'mesh' | 'texture' }
);

/** Field defaults describe a newly added row, independent of the graph's authored rows. */
export type GeneratorField = Scalar & { default: number | boolean | string };
type Fields = Record<string, GeneratorField>;
export type GeneratorInput = Scalar | Presentation & (
  | { type: 'curve'; closed: boolean }
  | { type: 'struct'; fields: Fields }
  | { type: 'list'; fields: Fields; min?: number; max?: number }
);
export interface GeneratorSpec { version: 1; inputs: Record<string, GeneratorInput> }

function requireValue(ok: unknown, path: string, reason: string): asserts ok {
  if (!ok) throw new Error(path + ': ' + reason);
}

function record(value: unknown, path: string): asserts value is Record<string, unknown> {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), path, 'expected an object');
}

function names(obj: object, path: string, fields: string[]) {
  for (const k of Object.keys(obj)) requireValue(fields.includes(k), path + '.' + k, 'unknown field');
}

function declaration(d: GeneratorInput | GeneratorField, key: string, path: string, member: boolean) {
  requireValue(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key) && key !== 'constructor' && key !== 'prototype',
    path, 'use a lower-case snake_case name starting with a letter');
  record(d, path);
  const keys = ['type', 'label', 'desc'];
  if (member) keys.push('default');
  for (const k of ['label', 'desc'] as const) {
    if (k in d) requireValue(typeof d[k] === 'string' && d[k].trim(), path + '.' + k, 'expected non-empty text');
  }
  switch (d.type) {
    case 'curve':
      requireValue(!member && typeof d.closed === 'boolean', path, 'a curve is a top-level input with closed set to true or false');
      keys.push('closed');
      break;
    case 'struct': case 'list':
      requireValue(!member, path, 'nested structs and lists are unsupported');
      record(d.fields, path + '.fields');
      requireValue(Object.keys(d.fields).length, path + '.fields', 'declare at least one field');
      for (const [k, field] of Object.entries(d.fields)) {
        const name = path + '.fields.' + k;
        declaration(field, k, name, true);
        scalar(field, field.default, name + '.default');
      }
      keys.push('fields');
      if (d.type === 'list') {
        keys.push('min', 'max');
        const { min = 0, max = 128 } = d;
        requireValue(Number.isInteger(min) && Number.isInteger(max) && 0 <= min && min <= max && max <= 1024,
          path, 'list bounds must be integers with 0 <= min <= max <= 1024');
      }
      break;
    case 'float': case 'int': {
      keys.push('min', 'max', 'step');
      const valid = d.type === 'float' ? Number.isFinite : Number.isSafeInteger;
      for (const k of ['min', 'max', 'step'] as const) {
        if (k in d) requireValue(valid(d[k]), path + '.' + k, 'expected a finite ' + d.type);
      }
      requireValue(d.step === undefined || d.step > 0, path + '.step', 'expected a positive step');
      requireValue(d.min === undefined || d.max === undefined || d.min <= d.max, path, 'min exceeds max');
      break;
    }
    case 'enum':
      keys.push('options');
      requireValue(Array.isArray(d.options) && d.options.length && new Set(d.options).size === d.options.length &&
        d.options.every(v => typeof v === 'string' && v.trim() && !/[\0\r\n]/.test(v)), path + '.options', 'expected distinct non-empty strings');
      break;
    case 'mesh': case 'texture': case 'color': case 'string': case 'bool': break;
    default: throw new Error(path + '.type: unknown generator input type');
  }
  names(d, path, keys);
}

function scalar(d: Scalar, v: unknown, path: string) {
  switch (d.type) {
    case 'int': case 'float':
      requireValue(typeof v === 'number' && Number.isFinite(v) && (d.type !== 'int' || Number.isSafeInteger(v)), path, 'expected a finite ' + d.type);
      requireValue(d.min === undefined || v >= d.min, path, 'below minimum ' + d.min);
      requireValue(d.max === undefined || v <= d.max, path, 'above maximum ' + d.max);
      break;
    case 'bool': requireValue(typeof v === 'boolean', path, 'expected true or false'); break;
    case 'string': requireValue(typeof v === 'string', path, 'expected a string'); break;
    case 'enum': requireValue(typeof v === 'string' && d.options.includes(v), path, 'expected one of ' + JSON.stringify(d.options)); break;
    case 'color': requireValue(typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v), path, 'expected #rrggbb'); break;
    case 'mesh': case 'texture': {
      if (v === '') break;
      const ext = d.type === 'mesh' ? /\.glb$/i : /\.(png|jpe?g)$/i;
      requireValue(typeof v === 'string' && ext.test(v) && !/[\\:?#\x00-\x1f]/.test(v) &&
        v.split('/').every(part => part && part !== '.' && part !== '..'), path,
        'expected an empty string or a package-relative ' + (d.type === 'mesh' ? 'GLB' : 'PNG or JPEG') + ' path');
      break;
    }
  }
  return v;
}

function row(fields: Fields, v: unknown, path: string, fallback?: Record<string, unknown>) {
  record(v, path);
  names(v, path, Object.keys(fields));
  return Object.fromEntries(Object.entries(fields).map(([k, field]) => {
    const value = Object.hasOwn(v, k) ? v[k] : fallback ? fallback[k] ?? field.default : undefined;
    return [k, scalar(field, value, path + '.' + k)];
  }));
}

function resolve(d: GeneratorInput, v: unknown, path: string, fallback?: any) {
  switch (d.type) {
    case 'curve': {
      const min = d.closed ? 3 : 2;
      requireValue(Array.isArray(v) && v.length >= min, path, 'expected at least ' + min + ' points');
      const seen = new Set<string>();
      const points: number[][] = [];
      for (const p of v) {
        requireValue(Array.isArray(p) && p.length === 3 && p.every(Number.isFinite), path + '[' + points.length + ']', 'expected finite [x,y,z]');
        const key = p.join(',');
        requireValue(!points.length || points.at(-1)!.join(',') !== key, path, 'consecutive curve points must differ');
        seen.add(key);
        points.push([...p]);
      }
      requireValue(seen.size >= min, path, 'expected at least ' + min + ' distinct points');
      requireValue(!d.closed || points[0].join(',') !== points.at(-1)!.join(','), path, 'omit the repeated closing point');
      return points;
    }
    case 'struct': return row(d.fields, v, path, fallback);
    case 'list': {
      const { min = 0, max = 128 } = d;
      requireValue(Array.isArray(v) && v.length >= min && v.length <= max, path, 'expected a list with ' + min + ' to ' + max + ' rows');
      return Array.from(v, (item, i) => row(d.fields, item, path + '[' + i + ']', fallback && (fallback[i] ?? {})));
    }
    default: return scalar(d, v, path);
  }
}

/**
 * Validate an opt-in generator and return a fresh value for each exposed var. Overrides may omit
 * fields. A list override supplies its length, inherits authored rows by position, and starts new
 * rows from field defaults. Throws with the first bad field's path. No file access or coercion.
 */
export function resolveGeneratorInputs(graph: GraphSpec, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const spec = graph.meta?.generator;
  record(spec, 'meta.generator');
  names(spec, 'meta.generator', ['version', 'inputs']);
  requireValue(spec.version === 1, 'meta.generator.version', 'expected 1');
  record(spec.inputs, 'meta.generator.inputs');
  record(graph.vars, 'vars');
  record(overrides, 'overrides');
  names(overrides, 'overrides', Object.keys(spec.inputs));
  const result: Record<string, unknown> = {};
  let curve = false;
  for (const [key, d] of Object.entries(spec.inputs)) {
    const path = 'meta.generator.inputs.' + key;
    declaration(d, key, path, false);
    if (d.type === 'curve') {
      requireValue(!curve, path, 'only one curve input is supported');
      curve = true;
    }
    requireValue(Object.hasOwn(graph.vars, key), 'vars.' + key, 'missing generator default');
    const base = resolve(d, graph.vars[key], 'vars.' + key);
    result[key] = Object.hasOwn(overrides, key) ? resolve(d, overrides[key], 'overrides.' + key, base) : base;
  }
  return result;
}
