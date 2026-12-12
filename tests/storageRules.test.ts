import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Firebase Storage client access policy', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
  it('keeps direct browser reads and writes denied; media uses authenticated Functions routes', () => {
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('service firebase.storage');
    expect(rules).toContain('allow read, write: if false;');
  });
});
