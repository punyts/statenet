/**
 * Text uploads are imported as state, and no stream is kept (docs/design/statenet-media.md, "What it replaces"): CSV to
 * records, Markdown and plain text to paragraphs, JSON as it is. Keys are made so none is integer-like.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Most records a CSV import keeps, and most paragraphs a text import keeps */
export const MAX_IMPORTED_ROWS = 10_000;

/** The rows of a CSV text (RFC 4180: quoted fields, doubled quotes, CRLF or LF) */
export const parseCsv = (text: string): string[][] => {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    for (let index = 0; index < text.length; index++) {
        const character = text[index] as string;
        if (quoted) {
            if (character === '"') {
                if (text[index + 1] === '"') {
                    field += '"';
                    index++;
                } else quoted = false;
            } else field += character;
            continue;
        }
        if (character === '"') quoted = true;
        else if (character === ',') {
            row.push(field);
            field = '';
        } else if (character === '\n' || character === '\r') {
            if (character === '\r' && text[index + 1] === '\n') index++;
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else field += character;
    }
    if (field !== '' || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows.filter((cells) => cells.some((cell) => cell !== ''));
};

/** A header as a key: lower-case letters, digits and _, starting with a letter; `column` when nothing is left */
const keyOf = (header: string, taken: Set<string>): string => {
    let key = header
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60);
    if (key === '') key = 'column';
    if (!/^[a-z]/.test(key)) key = `c_${key}`;
    let unique = key;
    for (let suffix = 2; taken.has(unique); suffix++) unique = `${key}_${suffix}`;
    taken.add(unique);
    return unique;
};

/** A CSV as `{ columns: { <key>: <header> }, records: { r1: { <key>: <text> } } }`: the first row names the columns */
export const importCsv = (text: string): { [key: string]: Json } => {
    const [header = [], ...rows] = parseCsv(text.replace(/^﻿/, ''));
    const taken = new Set<string>();
    const keys = header.map((name) => keyOf(name, taken));
    const columns: { [key: string]: Json } = {};
    keys.forEach((key, index) => (columns[key] = header[index] as string));
    const records: { [key: string]: Json } = {};
    rows.slice(0, MAX_IMPORTED_ROWS).forEach((cells, index) => {
        const record: { [key: string]: Json } = {};
        keys.forEach((key, column) => (record[key] = cells[column] ?? ''));
        records[`r${index + 1}`] = record;
    });
    return { columns, records };
};

/** Markdown or plain text as `{ paragraphs: { p1: <text> } }`: paragraphs are split at blank lines */
export const importParagraphs = (text: string): { [key: string]: Json } => {
    const paragraphs: { [key: string]: Json } = {};
    text.replace(/^﻿/, '')
        .replace(/\r\n?/g, '\n')
        .split(/\n\s*\n/)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph !== '')
        .slice(0, MAX_IMPORTED_ROWS)
        .forEach((paragraph, index) => (paragraphs[`p${index + 1}`] = paragraph));
    return { paragraphs };
};

/** A text upload's content as state, by its detected type (`text/csv`, `text/markdown`, `text/plain`, `application/json`) */
export const importText = (type: string, text: string): Json => {
    if (type === 'text/csv') return importCsv(text);
    if (type === 'application/json') return JSON.parse(text.replace(/^﻿/, '')) as Json;
    return importParagraphs(text);
};

/** Keys an imported object may not have: they would reach an object's prototype */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** A key a JSON object would move to the front: an array index */
const INTEGER_LIKE = /^(?:0|[1-9][0-9]*)$/;

/** Most levels an imported JSON value may have */
export const MAX_IMPORTED_DEPTH = 64;

/**
 * Why imported JSON may not be state, or undefined when it may: a key that is integer-like (a JSON object would reorder
 * it) or reaches a prototype (`__proto__`, `constructor`, `prototype`), an object with a stream source (`sha256:<hex>`,
 * a forged stream record would read bytes by their hash), or more than `MAX_IMPORTED_DEPTH` levels. The reason names a
 * path, never a value
 */
export const importedJsonProblem = (value: unknown): string | undefined => {
    const visit = (node: unknown, path: string, depth: number): string | undefined => {
        if (depth > MAX_IMPORTED_DEPTH) return `${path} is nested too deep`;
        if (Array.isArray(node)) {
            for (let index = 0; index < node.length; index++) {
                const found = visit(node[index], `${path}[${index}]`, depth + 1);
                if (found !== undefined) return found;
            }
            return undefined;
        }
        if (typeof node !== 'object' || node === null) return undefined;
        for (const [key, child] of Object.entries(node)) {
            if (FORBIDDEN_KEYS.has(key)) return `${path} has a key that is not allowed`;
            if (INTEGER_LIKE.test(key)) return `${path} has an integer-like key`;
            if (key === 'source' && typeof child === 'string' && /^sha256:/i.test(child)) return `${path} holds a stream source`;
            const found = visit(child, `${path}.${key}`, depth + 1);
            if (found !== undefined) return found;
        }
        return undefined;
    };
    return visit(value, '$', 0);
};
