import { runOmegaVoiceTurn, type OmegaSpeechProvider } from '@future-agi/omega-core';
import { askAgent, type AgentAnswer } from './agent.js';
import type { RunEvidence } from './evidence.js';

// The browser handles the microphone and speakers. Only UTF-8 text crosses the loopback connection.
export function textSpeechProvider(): OmegaSpeechProvider {
  return {
    id: 'browser-text',
    supports: ['text'],
    transcribe: async ({ audio }) => ({
      text: audio instanceof Blob ? await audio.text() : new TextDecoder().decode(audio),
    }),
    synthesize: async ({ text }) => ({
      audio: new TextEncoder().encode(text), format: 'txt', contentType: 'text/plain',
    }),
  };
}

export async function voiceAsk(evidence: RunEvidence, question: string) {
  const speech = textSpeechProvider();
  let answer: AgentAnswer | undefined;
  const turn = await runOmegaVoiceTurn({
    speech,
    audio: new TextEncoder().encode(question),
    transcribe: { mimeType: 'text/plain', language: 'en' },
    synthesize: { format: 'txt' },
    run: async (transcript) => {
      answer = await askAgent(evidence, transcript);
      return answer.text;
    },
    latencySlo: { mouthToEarMs: 5000 },
  });
  if (!answer) throw new Error('Voice turn did not run the agent');
  return {
    answer,
    voice: {
      provider: speech.id,
      transcript: turn.transcript,
      latency: turn.latencyDecision?.kind ?? 'unknown',
    },
  };
}
