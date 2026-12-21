import { OmegaRuntime, ProviderRegistry, gatewayModel } from '@future-agi/omega-core';
import { chronoModel } from './azure-local.js';
import type { ChronoFinding } from './chrono.js';

export type AgentEndpoint = { url: string; token: string };
type Role = { id: string; name: string; instructions: string };

export const triageAgent: Role = {
  id: 'nightshift-triage', name: 'Nightshift triage lead',
  instructions: 'You triage one SonarQube finding for an unattended night shift. Answer with exactly one word: "repair" when replacing the global parser call with the Number method is behaviour-preserving in the shown code, otherwise "skip".',
};
export const reviewAgent: Role = {
  id: 'nightshift-reviewer', name: 'Nightshift reviewer',
  instructions: 'You review one candidate patch produced by another agent. Answer with exactly one word: "accept" when the diff only qualifies the reported global parser call as the Number method and the Docker test run passed, otherwise "reject".',
};

export async function askAgent(endpoint: AgentEndpoint, role: Role, input: string, allowed: readonly string[]): Promise<string> {
  const providers = new ProviderRegistry();
  providers.register(gatewayModel({ id: chronoModel, model: chronoModel, baseUrl: endpoint.url, apiKey: endpoint.token, apiMode: 'chat', retry: false }));
  const runtime = new OmegaRuntime({ providers, journal: false });
  const output = await runtime.run({ ...role, model: chronoModel }, { input });
  const answer = String(output.content).trim().toLowerCase().replace(/[^a-z]/g, '');
  if (!allowed.includes(answer)) throw Error(`${role.name} gave no valid decision`);
  return answer;
}

export const triageInput = (finding: ChronoFinding, snippet: string) =>
  `Finding ${finding.id} (typescript:S7773) at ${finding.file}:${finding.line}:${finding.column}: prefer Number.${finding.parser} over ${finding.parser}.\n\n${snippet}`;
export const reviewInput = (finding: ChronoFinding, diff: string, tests: string) =>
  `Finding ${finding.id} at ${finding.file}:${finding.line}. Docker test result: ${tests}.\n\n${diff}`;
