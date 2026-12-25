import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractRules, extractTranscriptFacts } from '../../src/extractor/rule-based.js';
import type { SessionMeta } from '../../src/types.js';

const timestamp = '2026-12-24T00:00:00Z';
const session: SessionMeta = {
  id: 'ses_rules',
  projectSlug: 'thebigbrain',
  workingDirectory: '.',
  startedAt: timestamp,
  durationMs: 85000,
  commands: [
    'pnpm exec node --test',
    'pnpm exec node --test',
    'pnpm exec node --test',
    "git commit -m 'feat: add checkout'",
    "git commit -m 'fix(checkout): handle empty cart'",
    'rg checkout',
    'rg orders',
  ].map(command => ({ command, timestamp, exitCode: 0 })),
  filesEdited: [
    'package.json',
    'tsconfig.json',
    'tests\\checkout.test.ts',
    'tests/orders.test.ts',
    'tests/cart.spec.ts',
  ].map(path => ({ path, timestamp, operation: 'edit' })),
  errors: ['Checkout failed with status 502', 'Checkout failed with status 503'].map(
    message => ({ message, timestamp })
  ),
  gitDiffStat: { filesChanged: 5, insertions: 36, deletions: 4 },
};

test('extracts conventions, recurring signals, tools and diff stats from a session fixture', () => {
  const result = extractRules(session);
  const descriptions = result.conventions?.map(convention => convention.description) ?? [];
  assert.ok(descriptions.includes('Package manager: pnpm'));
  assert.ok(descriptions.includes('Test runner: node --test'));
  assert.ok(descriptions.includes('Uses Conventional Commits format (feat:, fix:, etc.)'));
  assert.ok(descriptions.includes('Configuration files centralized in project root'));
  assert.deepEqual(
    result.conventions?.find(convention => convention.examples.includes('tests/checkout.test.ts'))
      ?.examples,
    ['tests/checkout.test.ts', 'tests/orders.test.ts', 'tests/cart.spec.ts']
  );
  assert.ok(result.patterns?.some(pattern =>
    pattern.description === 'Frequently used command pattern: pnpm exec node --test'
      && pattern.occurrences === 3
  ));
  assert.ok(result.patterns?.some(pattern =>
    pattern.description === 'Recurring error: Checkout failed with status <NUM>'
      && pattern.occurrences === 2
  ));
  assert.deepEqual(result.tools, [{ tool: 'rg', count: 2, context: ['rg checkout', 'rg orders'] }]);
  assert.match(result.summary ?? '', /7 commands, 5 file edits, 2 errors/);
  assert.match(result.summary ?? '', /Git diff: 5 files changed, \+36\/-4/);
});

test('does not infer conventions from failed commands, repeated edits, or nested configs', () => {
  const result = extractRules({
    ...session,
    durationMs: 0,
    commands: [{ command: 'npm exec vitest', timestamp, exitCode: 1 }],
    filesEdited: [
      'tests\\checkout.test.ts', 'tests/checkout.test.ts', 'tests/checkout.test.ts',
      'package.json', 'packages/web/tsconfig.json',
    ].map(path => ({ path, timestamp, operation: 'edit' })),
    errors: [{ message: 'constructor', timestamp }, { message: 'constructor', timestamp }],
    gitDiffStat: undefined,
  });
  assert.deepEqual(result.conventions, []);
  assert.equal(result.patterns?.[0]?.occurrences, 2);
  assert.match(result.summary ?? '', /: 0s/);
  assert.doesNotMatch(result.summary ?? '', /Git diff/);
});

test('extracts explicit user facts and favorite preferences from a transcript', () => {
  const transcript = [
    'User: film favorit gua : indiana jones and the temple of doom',
    '',
    'Assistant: Pilihan bagus. Film favorit gua juga seria.',
    '',
    'User: my favorite film is Back to the Future',
    '',
    'Assistant: Nice.',
    '',
    'User: ingat ya: pakai pnpm buat package manager',
    '',
    'Assistant: Oke, dicatat.',
  ].join('\n');

  const facts = extractTranscriptFacts(transcript);
  assert.deepEqual(facts, [
    { topic: 'Film favorit', value: 'indiana jones and the temple of doom' },
    { topic: 'Favorite film', value: 'Back to the Future' },
    { topic: 'Remembered fact', value: 'pakai pnpm buat package manager' },
  ]);

  const attempt = extractRules({
    ...session,
    commands: [],
    filesEdited: [],
    errors: [],
    durationMs: 10000,
  }, 'User: film favorit gua : indiana jones and the temple of doom\n\nAssistant: Sip.');
  assert.deepEqual(attempt.facts, [
    { topic: 'Film favorit', value: 'indiana jones and the temple of doom' },
  ]);
  assert.match(attempt.summary ?? '', /\| 1 fact$/);
});

test('ignores questions, assistant claims, and duplicate facts', () => {
  const transcript = [
    'User: film favorit gua : indiana jones',
    '',
    'Assistant: Film favorit gua : Indiana Jones',
    '',
    'User: film favorit gua apa ya',
    '',
    'Assistant: Belum tahu.',
    '',
    'User: apa nama film favorit gua? Jawab singkat.',
    '',
    'Assistant: Indiana Jones.',
    '',
    'User: film favorit gua : indiana jones',
    '',
    'Assistant: Oke.',
  ].join('\n');

  assert.deepEqual(extractTranscriptFacts(transcript), [
    { topic: 'Film favorit', value: 'indiana jones' },
  ]);
});
