/**
 * Secret detection patterns for TokenGate's on-device secret scrubber.
 * Pure TypeScript (zero Node dependencies) so it runs identically in both
 * the local proxy and the Phase 4 in-browser live demo.
 */

export type SecretCategory = 'api_key' | 'private_key' | 'token' | 'password' | 'env';

export interface SecretPattern {
  id: string;
  label: string;
  category: SecretCategory;
  placeholder: string;
  regex: RegExp;
  /** Optional capture group index containing the sensitive value to redact (default: whole match). */
  valueGroup?: number;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  // PEM / SSH private keys
  {
    id: 'pem_private_key',
    label: 'PEM Private Key',
    category: 'private_key',
    placeholder: '[REDACTED:PRIVATE_KEY]',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  // Anthropic API keys
  {
    id: 'anthropic_api_key',
    label: 'Anthropic API Key',
    category: 'api_key',
    placeholder: '[REDACTED:ANTHROPIC_KEY]',
    regex: /\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  // OpenAI API keys (legacy sk-... and project sk-proj-...)
  {
    id: 'openai_api_key',
    label: 'OpenAI API Key',
    category: 'api_key',
    placeholder: '[REDACTED:OPENAI_KEY]',
    regex: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  // Google / Gemini API keys
  {
    id: 'google_api_key',
    label: 'Google / Gemini API Key',
    category: 'api_key',
    placeholder: '[REDACTED:GOOGLE_KEY]',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  // AWS Access Key IDs
  {
    id: 'aws_access_key',
    label: 'AWS Access Key ID',
    category: 'api_key',
    placeholder: '[REDACTED:AWS_KEY]',
    regex: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
  },
  // GitHub tokens (classic, fine-grained, OAuth, app)
  {
    id: 'github_token',
    label: 'GitHub Token',
    category: 'token',
    placeholder: '[REDACTED:GITHUB_TOKEN]',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
  },
  // Stripe keys
  {
    id: 'stripe_api_key',
    label: 'Stripe API Key',
    category: 'api_key',
    placeholder: '[REDACTED:STRIPE_KEY]',
    regex: /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{20,}\b/g,
  },
  // Slack tokens
  {
    id: 'slack_token',
    label: 'Slack Token',
    category: 'token',
    placeholder: '[REDACTED:SLACK_TOKEN]',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  },
  // JWT tokens
  {
    id: 'jwt_token',
    label: 'JWT Bearer Token',
    category: 'token',
    placeholder: '[REDACTED:JWT]',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  // Database connection strings with embedded credentials
  {
    id: 'db_connection_url',
    label: 'Database Connection URL',
    category: 'password',
    placeholder: '[REDACTED:DB_CREDENTIALS]',
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/@]+:([^@\s/]+)@/gi,
    valueGroup: 1,
  },
  // .env-style secret assignments (API_KEY=..., SECRET=..., TOKEN=..., PASSWORD=...)
  {
    id: 'env_secret',
    label: '.env Secret Assignment',
    category: 'env',
    placeholder: '[REDACTED:ENV_SECRET]',
    regex: /(?:^|[\n\r])\s*(?:export\s+)?([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY|CLIENT_SECRET)[A-Z0-9_]*)\s*=\s*["']?([^\s"'\n\r#]{8,})["']?/gm,
    valueGroup: 2,
  },
  // Generic password assignments (password: "...", passwd=..., pwd=...)
  {
    id: 'password_assignment',
    label: 'Password Assignment',
    category: 'password',
    placeholder: '[REDACTED:PASSWORD]',
    regex: /\b(?:password|passwd|pwd|db_pass|secret_key)\b\s*[:=]\s*["']?([^\s"',;\n\r]{6,})["']?/gi,
    valueGroup: 1,
  },
];
