/**
 * Random QA assignment within a team, respecting a per-QA open-review cap and
 * never assigning a QA their own tickets.
 *
 * qas:   [{id, email, team_id}]
 * loads: Map<qaId, openCount> (mutated by the caller after each assignment)
 */
export function pickQa({ qas, loads, cap, teamId, agentEmail, rng = Math.random }) {
  const eligible = qas.filter(
    (q) =>
      q.team_id === teamId &&
      (!agentEmail || q.email?.toLowerCase() !== agentEmail.toLowerCase()) &&
      (loads.get(q.id) || 0) < cap,
  );
  if (!eligible.length) return null;
  return eligible[Math.floor(rng() * eligible.length)];
}
