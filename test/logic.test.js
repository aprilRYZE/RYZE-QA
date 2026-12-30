import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTotal, computePriority, criticalFail, CATEGORIES } from '../shared/rubric.js';
import { pickQa } from '../netlify/functions/_lib/assign.mjs';
import { normalise } from '../netlify/functions/_lib/audit.mjs';

const all = (r) => Object.fromEntries(CATEGORIES.map((c) => [c.key, { result: r }]));

test('weights sum to 100 and perfect ticket scores 100', () => {
  assert.equal(CATEGORIES.reduce((s, c) => s + c.weight, 0), 100);
  assert.equal(computeTotal(all('pass')), 100);
});

test('N/A is excluded and re-normalised', () => {
  const r = all('pass'); r.procedure_compliance = { result: 'na' }; r.tone = { result: 'fail' };
  assert.equal(computeTotal(r), Math.round(((100 - 25 - 5) / 75) * 1000) / 10);
});

test('clean ticket is low priority and not manual', () => {
  const p = computePriority({ results: all('pass'), confidence: 0.9 });
  assert.equal(p.needs_manual, false); assert.equal(p.priority, 'low');
});

test('critical fail + negative csat is high priority', () => {
  const r = all('pass'); r.procedure_compliance = { result: 'fail' };
  assert.ok(criticalFail(r));
  const p = computePriority({ results: r, csat: 'bad', flags: ['financial_loss'] });
  assert.equal(p.priority, 'high'); assert.ok(p.needs_manual);
});

test('only auto-QA fail (grammar) stays below manual threshold', () => {
  const r = all('pass'); r.grammar_spelling = { result: 'fail' };
  assert.equal(computePriority({ results: r, confidence: 0.9 }).needs_manual, false);
});

test('low confidence alone escalates a clean ticket to manual after other signals', () => {
  const p = computePriority({ results: all('pass'), confidence: 0.3, csat: 'bad' });
  assert.ok(p.needs_manual);
});

test('assignment is random within team, respects cap and excludes self', () => {
  const qas = [
    { id: 'a', email: 'a@x.com', team_id: 't1' }, { id: 'b', email: 'b@x.com', team_id: 't1' },
    { id: 'c', email: 'c@x.com', team_id: 't2' },
  ];
  const loads = new Map([['a', 5]]);
  assert.equal(pickQa({ qas, loads, cap: 5, teamId: 't1', agentEmail: 'z@x.com' }).id, 'b'); // a at cap
  assert.equal(pickQa({ qas, loads: new Map(), cap: 5, teamId: 't1', agentEmail: 'b@x.com' }).id, 'a'); // not self
  assert.equal(pickQa({ qas, loads: new Map(), cap: 5, teamId: 't3' }), null);
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(pickQa({ qas, loads: new Map(), cap: 5, teamId: 't1' }).id);
  assert.deepEqual([...seen].sort(), ['a', 'b']);
});

test('normalise survives malformed model output', () => {
  const n = normalise({ categories: { tone: { result: 'maybe' } }, confidence: 7, risk_flags: ['bogus', 'rude_agent'], kb_articles_used: [1, 99] }, [{ id: 1 }]);
  assert.equal(n.results.tone.result, 'na'); assert.equal(n.confidence, 1);
  assert.deepEqual(n.flags, ['rude_agent']); assert.deepEqual(n.kb_articles_used, [1]);
  assert.equal(Object.keys(n.results).length, 7);
});

test('pickQa: QA group covers every team in that group', () => {
  const qas = [{ id: 'g1', email: 'g@x.com', team_id: null, qa_group: 'M' }, { id: 'o1', email: 'o@x.com', team_id: null, qa_group: 'E' }];
  assert.equal(pickQa({ qas, loads: new Map(), cap: 5, teamId: 't9', teamGroup: 'M' }).id, 'g1');
  assert.equal(pickQa({ qas, loads: new Map(), cap: 5, teamId: 't9', teamGroup: null }), null);
});
