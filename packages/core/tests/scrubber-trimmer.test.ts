import { describe, expect, it } from 'vitest';
import { scrubText, trimTextLight } from '../src/index.js';

describe('Secret Scrubber (@tokengate/core)', () => {
  it('detects and redacts API keys, tokens, PEM keys, .env secrets, and passwords', () => {
    const sample = [
      'OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz1234567890',
      'Anthropic: sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234567890',
      'AWS: AKIAIOSFODNN7EXAMPLE',
      'GitHub: ghp_1234567890abcdefghijklmnopqrstuvwxyzABCD',
      'DB: postgres://admin:superSecretPass99@db.example.com/prod',
      'MY_CUSTOM_SECRET=very_secret_value_12345',
      'password = "my_login_password"',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAtestkeydata\n-----END RSA PRIVATE KEY-----',
    ].join('\n');

    const res = scrubText(sample);
    expect(res.totalRedactions).toBeGreaterThanOrEqual(7);
    expect(res.text).not.toContain('sk-proj-abcdefghijklmnopqrstuvwxyz1234567890');
    expect(res.text).not.toContain('sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234567890');
    expect(res.text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(res.text).not.toContain('ghp_1234567890abcdefghijklmnopqrstuvwxyzABCD');
    expect(res.text).not.toContain('superSecretPass99');
    expect(res.text).not.toContain('very_secret_value_12345');
    expect(res.text).not.toContain('my_login_password');
    expect(res.text).not.toContain('MIIEowIBAAKCAQEAtestkeydata');

    // Findings must only include rule metadata, never the secret values
    const serializedFindings = JSON.stringify(res.findings);
    expect(serializedFindings).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(serializedFindings).not.toContain('superSecretPass99');
    expect(res.findings.some((f) => f.ruleId === 'aws_access_key')).toBe(true);
    expect(res.findings.some((f) => f.ruleId === 'pem_private_key')).toBe(true);
  });

  it('leaves clean code and prompts untouched', () => {
    const clean = 'function add(a: number, b: number) {\n  return a + b;\n}';
    const res = scrubText(clean);
    expect(res.totalRedactions).toBe(0);
    expect(res.findings).toEqual([]);
    expect(res.text).toBe(clean);
  });
});

describe('Light Token Trimmer (@tokengate/core)', () => {
  it('trims trailing whitespace, excessive blank lines, and consecutive duplicate log lines', () => {
    const noisy = [
      '  function hello() {   ',
      '    return "world";    ',
      '  }',
      '',
      '',
      '',
      '',
      'ERROR: connection refused at 127.0.0.1:5432 retrying...',
      'ERROR: connection refused at 127.0.0.1:5432 retrying...',
      'ERROR: connection refused at 127.0.0.1:5432 retrying...',
      'Done.',
    ].join('\n');

    const res = trimTextLight(noisy);
    expect(res.duplicateLinesRemoved).toBe(2);
    expect(res.charsSaved).toBeGreaterThan(80);
    expect(res.tokensSavedEst).toBeGreaterThan(15);
    // Preserves leading code indentation
    expect(res.text).toContain('  function hello() {');
    expect(res.text).toContain('    return "world";');
    // Collapses 4 blank lines to 1 blank line
    expect(res.text).not.toContain('\n\n\n');
  });
});
