import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const readPage = (name: string) => fs.readFileSync(path.resolve(process.cwd(), 'public', name), 'utf8');

describe('public legal pages', () => {
  const privacy = readPage('privacy.html');
  const terms = readPage('terms.html');
  const deletion = readPage('data-deletion.html');

  it('identifies the operator, trading name, product, address, and contact channels', () => {
    for (const page of [privacy, terms, deletion]) {
      expect(page).toContain('https://bakayise.com');
      expect(page).toContain('https://konnector.bakayise.com');
      expect(page).toContain('Bakayise');
      expect(page).toContain('Konnector');
      expect(page).toContain('Jabu Msiza');
      expect(page).toContain('unregistered business');
      expect(page).toContain('17 Iris Street, Witbank 1034, South Africa');
      expect(page).toContain('legal.konnector@bakayise.com');
      expect(page).toContain('support.konnector@bakayise.com');
      expect(page).not.toContain('Operator information is required');
      expect(page).not.toContain('operator details are required');
    }
    expect(terms).toContain('konnector@bakayise.com');
  });

  it('describes POPIA rights, service providers, international processing, and inactive retention accurately', () => {
    expect(privacy).toContain('POPIA');
    expect(privacy).toContain('Meta and WhatsApp');
    expect(privacy).toContain('outside South Africa');
    expect(privacy).toContain('dry-run mode and does not delete expired records');
    expect(privacy).toContain('Information Regulator of South Africa');
  });

  it('states South African governing law subject to review and preserves mandatory consumer rights', () => {
    expect(terms).toContain('laws of South Africa');
    expect(terms).toContain('Consumer Protection Act');
    expect(terms).toContain('mandatory legal protections');
    expect(terms).toContain('Suspension and termination');
  });

  it('explains account/workspace requests, an inaccessible-account path, and deletion limits', () => {
    expect(deletion).toContain('Delete Workspace');
    expect(deletion).toContain('Delete User Account');
    expect(deletion).toContain('If you cannot sign in');
    expect(deletion).toContain('contact the business or workspace administrator');
    expect(deletion).toContain('does not itself remove data held by Meta/WhatsApp');
    expect(deletion).toContain('Meta data-deletion callback is not active');
    expect(deletion).toContain('does not delete expired records');
  });

  it('retains responsive legal page styling and links all policies together', () => {
    for (const page of [privacy, terms, deletion]) {
      expect(page).toContain('<meta name="viewport"');
      expect(page).toContain('href="/privacy"');
      expect(page).toContain('href="/terms"');
      expect(page).toContain('href="/data-deletion"');
      expect(page).toContain('/legal.css');
    }
  });
});
