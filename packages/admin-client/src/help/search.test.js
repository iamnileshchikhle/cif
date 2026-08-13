import test from 'node:test';
import assert from 'node:assert/strict';
import { searchTopics, tokenize, tokensMatch } from './search.js';
import { TOPICS, SUGGESTED_TOPIC_IDS, getTopic } from './knowledgeBase.js';

// What the widget is actually for: someone types a question the way they'd say
// it out loud, and lands on the right answer. Each case is phrased the way a
// real user would, not the way the topic title is written.
const REAL_QUESTIONS = [
  ['how do I connect whatsapp', 'connect-whatsapp'],
  ['meta access token', 'connect-whatsapp'],
  ['setup gmail smtp', 'connect-email'],
  ['twilio', 'connect-sms'],
  ['botfather', 'connect-telegram'],
  ['my template got rejected', 'template-approval'],
  ['whatsapp template approval', 'template-approval'],
  ['my messages keep failing', 'send-failed'],
  ['24 hour window', 'session-window'],
  ['what does blocked mean', 'delivery-status'],
  ['callback url verify token', 'webhooks-incoming'],
  ['push events to my crm', 'webhooks-outgoing'],
  ['hmac signature', 'webhooks-outgoing'],
  ['api key for my own code', 'api-keys'],
  ['payment required upgrade', 'plan-limits'],
  ['add a colleague', 'invite-users'],
  ['change my password', 'change-password'],
  ['white label logo', 'branding'],
  ['everything is read only', 'suspended']
];

test('a real question finds the right answer', () => {
  for (const [question, expectedId] of REAL_QUESTIONS) {
    const results = searchTopics(question, TOPICS);
    assert.ok(results.length > 0, `"${question}" found nothing`);
    assert.equal(results[0].id, expectedId, `"${question}" ranked ${results[0].id} above ${expectedId}`);
  }
});

test('stop words alone match nothing', () => {
  assert.deepEqual(searchTopics('how do I', TOPICS), []);
  assert.deepEqual(searchTopics('what is the', TOPICS), []);
  assert.deepEqual(searchTopics('', TOPICS), []);
  assert.deepEqual(searchTopics('   ', TOPICS), []);
});

test('an unrelated question matches nothing rather than guessing', () => {
  // The widget offers the support escalation here; a confidently wrong answer
  // would be worse than admitting it doesn't know.
  assert.deepEqual(searchTopics('what is the weather in pune', TOPICS), []);
  assert.deepEqual(searchTopics('zzzzz qqqqq', TOPICS), []);
});

test('word endings do not have to match exactly', () => {
  // The user types how they speak; the knowledge base is written in the infinitive.
  assert.equal(searchTopics('sends are failing', TOPICS)[0].id, 'send-failed');
  assert.equal(searchTopics('message statuses', TOPICS)[0].id, 'delivery-status');
});

test('short tokens do not match unrelated longer words', () => {
  assert.equal(tokensMatch('id', 'identifier'), false);
  assert.equal(tokensMatch('fail', 'failing'), true);
  assert.equal(tokensMatch('message', 'messages'), true);
  assert.equal(tokensMatch('send', 'sender'), true);
});

test('tokenize drops punctuation and noise words', () => {
  assert.deepEqual(tokenize('How do I connect WhatsApp?'), ['connect', 'whatsapp']);
  assert.deepEqual(tokenize('error 402: payment required!'), ['error', '402', 'payment', 'required']);
});

test('results are capped so the panel stays scannable', () => {
  const results = searchTopics('message', TOPICS, { limit: 3 });
  assert.ok(results.length <= 3);
});

/* The knowledge base itself has to stay internally consistent — a related link
   pointing at a deleted topic would render a dead entry in the widget. */

test('every related id and suggested id resolves to a real topic', () => {
  for (const topic of TOPICS) {
    for (const relatedId of topic.related ?? []) {
      assert.ok(getTopic(relatedId), `${topic.id} links to missing topic ${relatedId}`);
    }
    assert.notEqual(topic.related?.includes(topic.id), true, `${topic.id} links to itself`);
  }

  for (const id of SUGGESTED_TOPIC_IDS) {
    assert.ok(getTopic(id), `suggested topic ${id} does not exist`);
  }
});

test('topic ids are unique and every topic has answerable content', () => {
  const ids = TOPICS.map((topic) => topic.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate topic id');

  for (const topic of TOPICS) {
    assert.ok(topic.title?.length > 0, `${topic.id} has no title`);
    assert.ok(topic.blocks?.length > 0, `${topic.id} has no content`);
    assert.ok(
      topic.blocks.every((block) => block.p || block.note || block.code || block.steps),
      `${topic.id} has an empty block`
    );
  }
});
