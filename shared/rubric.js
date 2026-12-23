// Shared by the frontend and Netlify functions.

export const CATEGORIES = [
  {
    key: 'relevance_resolution',
    label: 'Relevance & Resolution',
    weight: 25,
    critical: false,
    auto: false,
    definition:
      'Assess whether the agent was able to provide an accurate, complete, and contextually appropriate response that directly addresses the customer’s inquiry in a timely manner.',
  },
  {
    key: 'procedure_compliance',
    label: 'Procedure Compliance',
    weight: 25,
    critical: true,
    auto: false,
    definition:
      'Evaluate whether agents adhere to established procedures for completing backend functions such as cancellations, refunds, replacements, contact merging, and address changes etc. It evaluates the accuracy, consistency, and compliance with company policies and guidelines during these processes.',
  },
  {
    key: 'business_impact',
    label: 'Business Impact',
    weight: 20,
    critical: true,
    auto: false,
    definition:
      'Assess whether the interaction positively or negatively impacted the customer experience and the business. We want to do right by the customer with high positive customer impact and little to no negative business impact. Any negative impact on the business results in a markdown. ' +
      'IMPACT TO THE CUSTOMER: words or actions that specifically caused a negative CSAT, negative review, or overall frustration (e.g. customer wants to cancel immediately but is only sent a portal link and becomes more frustrated). ' +
      'IMPACT TO THE BUSINESS: backend functions that drive business decisions — Contact Reasons, CAF Submission, Product Tags, Cancellation Reason, RC note in Recharge, Problem Ticket — done incorrectly or missing. ' +
      'AGENT BEHAVIOR: agent was rude or condescending; incorrectly processed replacements or refunds resulting in financial loss; agent did not use available tools (e.g. look up the account via order number or address) and asked for unnecessary information (e.g. an alternate email).',
  },
  {
    key: 'personalization',
    label: 'Personalization',
    weight: 10,
    critical: false,
    auto: false,
    definition:
      'Assess whether the agent personalized the response by addressing the customer appropriately, considering their specific situation, and maintaining continuity throughout the interaction. The message should be tailored to the customer’s needs and context, rather than generic or one-size-fits-all.',
  },
  {
    key: 'grammar_spelling',
    label: 'Grammar & Spelling',
    weight: 5,
    critical: false,
    auto: true,
    definition:
      'Evaluate the message for grammar and spelling errors. Responses should be free from obvious mistakes that could negatively impact the company’s professionalism and credibility.',
  },
  {
    key: 'clarity_structure',
    label: 'Clarity & Structure',
    weight: 10,
    critical: false,
    auto: true,
    definition:
      'Assess if the agent’s response is easy to read, logically organized, and clearly communicates the intended message. It should flow in a structured manner, avoid unnecessary wording, confusion or disorganization, and effectively guide the customer on next steps.',
  },
  {
    key: 'tone',
    label: 'Tone',
    weight: 5,
    critical: false,
    auto: true,
    definition:
      'Assess whether the agent’s message uses language that aligns with RYZE’s guidelines and reflects a friendly, human connection. It should feel natural and empathetic, appropriate to the customer’s situation, rather than robotic or overly scripted.',
  },
];

export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);
export const CATEGORY_BY_KEY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

export const RISK_FLAGS = {
  negative_csat: 'Customer left negative CSAT',
  financial_loss: 'Possible financial loss (refund / replacement)',
  rude_agent: 'Agent rude or condescending',
  policy_violation: 'Possible policy / procedure violation',
  customer_frustration: 'Customer frustration caused by agent',
  kb_conflict: 'Response conflicts with Help Center article',
};

/**
 * results: { [categoryKey]: { result: 'pass' | 'fail' | 'na' } }
 * Weighted total on 0-100. N/A categories are dropped and the rest re-normalised.
 */
export function computeTotal(results) {
  let earned = 0;
  let possible = 0;
  for (const c of CATEGORIES) {
    const r = results?.[c.key]?.result;
    if (!r || r === 'na') continue;
    possible += c.weight;
    if (r === 'pass') earned += c.weight;
  }
  return possible === 0 ? null : Math.round((earned / possible) * 1000) / 10;
}

export function criticalFail(results) {
  return CATEGORIES.some((c) => c.critical && results?.[c.key]?.result === 'fail');
}

export function failedCategories(results) {
  return CATEGORIES.filter((c) => results?.[c.key]?.result === 'fail').map((c) => c.key);
}

/**
 * Decide how risky an AI pre-audit is and whether a human must look at it.
 * Returns { priority_score, priority: 'high'|'medium'|'low', needs_manual, reasons[] }
 */
export function computePriority({ results, confidence = 1, flags = [], csat = null, kbGap = false }, thresholds = {}) {
  const t = { passScore: 85, lowConfidence: 0.6, ...thresholds };
  const reasons = [];
  let score = 0;

  if (criticalFail(results)) {
    score += 50;
    reasons.push('Critical category failed (Procedure Compliance / Business Impact)');
  }
  const nonCriticalFails = CATEGORIES.filter((c) => !c.critical && results?.[c.key]?.result === 'fail');
  if (nonCriticalFails.length) {
    score += Math.min(30, nonCriticalFails.reduce((s, c) => s + c.weight, 0));
    reasons.push(`Failed: ${nonCriticalFails.map((c) => c.label).join(', ')}`);
  }
  if (flags.includes('financial_loss')) { score += 25; reasons.push(RISK_FLAGS.financial_loss); }
  if (flags.includes('rude_agent')) { score += 25; reasons.push(RISK_FLAGS.rude_agent); }
  if (flags.includes('policy_violation')) { score += 15; reasons.push(RISK_FLAGS.policy_violation); }
  if (flags.includes('kb_conflict')) { score += 10; reasons.push(RISK_FLAGS.kb_conflict); }
  if (csat === 'bad' || flags.includes('negative_csat')) { score += 20; reasons.push(RISK_FLAGS.negative_csat); }
  if (confidence < t.lowConfidence) { score += 15; reasons.push('AI confidence is low'); }
  if (kbGap) { score += 5; reasons.push('No matching Help Center article found'); }

  const total = computeTotal(results);
  if (total !== null && total < t.passScore && !reasons.length) {
    score += 20;
    reasons.push(`AI score below ${t.passScore}`);
  }

  score = Math.min(100, score);
  const priority = score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low';
  return { priority_score: score, priority, needs_manual: score >= 30, reasons };
}
