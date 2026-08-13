// Matching for the help widget. Kept as a pure function with no React and no
// imports so it can be tested directly with `node --test`.

// Dropped before matching: they appear in almost every question ("how do I…")
// and would otherwise make every topic look like a partial match.
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'any', 'are', 'be', 'been', 'but', 'by', 'can', 'do', 'does', 'for', 'from', 'get', 'give', 'have', 'how',
  'i', 'if', 'in', 'is', 'it', 'its', 'me', 'my', 'no', 'not', 'of', 'on', 'or', 'our', 'so', 'that', 'the', 'their', 'them',
  'then', 'there', 'they', 'this', 'to', 'up', 'was', 'we', 'what', 'when', 'where', 'which', 'why', 'will', 'with', 'you', 'your'
]);

// Title and keyword hits say far more about relevance than a word buried in a
// paragraph, which is why the body is worth so little by comparison.
const WEIGHT = { title: 6, keyword: 5, body: 1 };

// Below this, a "match" is usually one incidental body word — better to admit
// we don't know and offer the support escalation.
const MINIMUM_SCORE = 3;

export function tokenize(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

// Prefix matching in both directions, so "failing" finds "fail" and "message"
// finds "messages" without needing a stemmer. The length floor stops short
// words matching half the dictionary — "id" must not match "identifier".
export function tokensMatch(a, b) {
  if (a === b) return true;
  if (a.length >= 4 && b.startsWith(a)) return true;
  if (b.length >= 4 && a.startsWith(b)) return true;
  return false;
}

function blockText(block) {
  if (block.p) return block.p;
  if (block.note) return block.note;
  if (block.code) return block.code;
  if (block.steps) return block.steps.join(' ');
  return '';
}

// Built once per topic and cached on the topic object — the widget re-searches
// on every keystroke, and re-tokenizing the whole knowledge base each time is
// wasted work.
const indexCache = new WeakMap();

function indexOf(topic) {
  let index = indexCache.get(topic);
  if (!index) {
    index = {
      title: tokenize(topic.title),
      keywords: (topic.keywords ?? []).flatMap(tokenize),
      body: tokenize(topic.blocks.map(blockText).join(' '))
    };
    indexCache.set(topic, index);
  }
  return index;
}

function scoreTopic(topic, queryTokens) {
  const index = indexOf(topic);
  let score = 0;
  let matched = 0;

  for (const token of queryTokens) {
    // Each query word counts once, at the value of the best place it appears.
    let best = 0;
    if (index.title.some((entry) => tokensMatch(token, entry))) best = WEIGHT.title;
    else if (index.keywords.some((entry) => tokensMatch(token, entry))) best = WEIGHT.keyword;
    else if (index.body.some((entry) => tokensMatch(token, entry))) best = WEIGHT.body;

    if (best > 0) {
      score += best;
      matched += 1;
    }
  }

  // Someone who typed four words and hit three of them means it more than
  // someone who hit one out of four.
  if (queryTokens.length > 1) {
    score *= 1 + matched / queryTokens.length;
  }

  return score;
}

/**
 * Ranks topics against a free-text question.
 * Returns [] for an empty or unmatched query — the caller shows suggestions or
 * the escalation instead, rather than a list of near-misses.
 */
export function searchTopics(query, topics, { limit = 5 } = {}) {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  return topics
    .map((topic) => ({ topic, score: scoreTopic(topic, queryTokens) }))
    .filter((result) => result.score >= MINIMUM_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((result) => result.topic);
}
