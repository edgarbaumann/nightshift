import { escapeHtml, UNKNOWN } from '../report/format.js';
import type { Briefing } from './briefing.js';
import type { RunEvidence } from './evidence.js';

export const CALL_QUESTIONS = [
  'What went wrong?', 'What happened at the restart?', 'Did the quality gate pass?', 'What should I do next?',
  'Does the report match the log?', 'Was any work repeated?', 'Walk me through the night', "What don't you know?",
  'Who did what?',
] as const;

function runLabel({ summary }: RunEvidence): string {
  if (!summary) return 'Run summary missing';
  if (summary.kind === 'drill') return 'Drill (test run, not a night run)';
  if (summary.kind === 'night') return 'Night run';
  return 'Unknown run';
}

const visibleSources = 5;

function briefingSources(sources: string[]): string {
  const visible = escapeHtml(sources.slice(0, visibleSources).join(', ') || 'none');
  const remaining = escapeHtml(sources.slice(visibleSources).join(', '));
  const disclosure = remaining ? `<details><summary>Show all sources</summary><p>${remaining}</p></details>` : '';
  return `<div class="muted" id="briefing-sources"><p>Sources: ${visible}</p>${disclosure}</div>`;
}

export function renderCallPage(evidence: RunEvidence, briefing: Briefing): string {
  const id = evidence.summary?.shift_id ?? evidence.events[0]?.shift_id;
  const shift = escapeHtml(typeof id === 'string' ? id : UNKNOWN);
  const suggestions = CALL_QUESTIONS.map((question) => {
    const text = escapeHtml(question);
    return `<button type="button" class="suggestion" data-question="${text}">${text}</button>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Morning Call · ${shift}</title>
  <link rel="stylesheet" href="/app.css">
  <script src="/app.js" defer></script>
</head>
<body>
  <header>
    <div class="row"><h1>Morning Call</h1><span class="pill">${escapeHtml(runLabel(evidence))}</span></div>
    <p class="muted">Shift: ${shift}</p>
  </header>
  <main>
    <section class="card" aria-label="Briefing">
      <p id="briefing">${escapeHtml(briefing.text)}</p>
      <button type="button" id="play" class="primary">Play briefing</button>
      ${briefingSources(briefing.sources)}
      <p class="muted" id="omega-eval">Omega eval: checking…</p>
    </section>
    <form id="ask-form">
      <h2><label for="question">Ask about the night</label></h2>
      <input id="question" type="text" maxlength="500" required autocomplete="off" aria-describedby="notice">
      <div class="row">
        <button type="submit" class="primary">Ask</button>
        <button type="button" id="mic" aria-pressed="false" hidden>Speak</button>
      </div>
      <div id="suggestions" class="row" role="group" aria-label="Suggested questions">${suggestions}</div>
      <p id="notice" class="muted">Answers come only from this run's evidence. Speech recognition runs in your browser and may use your browser vendor's online service.</p>
    </form>
    <p id="status" role="status"></p>
    <ol id="answers" aria-live="polite" aria-label="Answers, newest first"></ol>
  </main>
</body>
</html>`;
}

export const CALL_PAGE_SCRIPT = `
'use strict';
const form = document.getElementById('ask-form');
const input = document.getElementById('question');
const mic = document.getElementById('mic');
const message = document.getElementById('status');
const play = document.getElementById('play');
const visibleSources = ${visibleSources};

const synth = window.speechSynthesis;
let currentSpeech;
let waiting = false;
let listening = false;

async function loadOmegaEval() {
  const line = document.getElementById('omega-eval');
  try {
    const response = await fetch('/eval');
    if (!response.ok) throw new Error('Request failed');
    const report = await response.json();
    line.textContent = report.text;
  } catch {
    line.textContent = 'Omega eval unavailable.';
  }
}
loadOmegaEval();

function stopSpeaking() {
  if (!currentSpeech) return;
  currentSpeech = null;
  play.textContent = 'Play briefing';
  play.setAttribute('aria-pressed', 'false');
  synth.cancel();
}

function speak(text, briefing = false) {
  if (!synth) return;
  stopSpeaking();
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = 'en-US';
  if (briefing) speech.rate = 1.1;
  currentSpeech = speech;
  play.textContent = 'Stop speaking';
  play.setAttribute('aria-pressed', 'true');
  speech.onend = () => {
    if (currentSpeech === speech) stopSpeaking();
  };
  speech.onerror = () => {
    if (currentSpeech !== speech) return;
    stopSpeaking();
    message.textContent = 'Audio playback failed. You can still read the text.';
  };
  synth.speak(speech);
}
if (!synth) {
  play.disabled = true;
  play.textContent = 'Playback unavailable';
} else {
  play.addEventListener('click', () => {
    if (currentSpeech) stopSpeaking();
    else speak(document.getElementById('briefing').textContent, true);
  });
}

function updateControls() {
  input.readOnly = waiting || listening;
  for (const button of document.querySelectorAll('#ask-form button, .source')) {
    button.disabled = waiting || (listening && button !== mic);
  }
  play.disabled = !synth || listening || waiting;
  mic.textContent = listening ? 'Listening…' : 'Speak';
  mic.setAttribute('aria-pressed', String(listening));
}

function element(tag, style, text) {
  const node = document.createElement(tag);
  node.className = style;
  node.textContent = text;
  return node;
}

function showAnswer(answer) {
  const card = element('li', 'card', '');
  const sources = element('div', 'row sources', answer.sources.length ? 'Sources:' : 'Sources: none');
  const extra = element('div', 'row sources', '');
  for (const [index, source] of answer.sources.entries()) {
    const group = index < visibleSources ? sources : extra;
    if (/^E\\d+$/.test(source)) {
      const button = element('button', 'source', source);
      button.type = 'button';
      button.dataset.question = 'What is ' + source + '?';
      bindQuestion(button);
      group.append(button);
    } else {
      group.append(element('code', '', source));
    }
  }
  if (extra.childElementCount) {
    const disclosure = element('details', '', '');
    disclosure.append(element('summary', '', 'Show all sources'), extra);
    sources.append(disclosure);
  }
  const label = answer.known ? 'Backed by evidence' : 'Not in the evidence';
  card.append(element('p', 'heard', 'I heard: ' + answer.voice.transcript),
    element('p', 'answer', answer.text), sources,
    element('span', answer.known ? 'pill backed' : 'pill unknown', label));
  document.getElementById('answers').prepend(card);
  card.scrollIntoView({ block: 'nearest' });
  if (answer.topic !== 'next_action') speak(answer.text);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const question = input.value.trim();
  if (input.readOnly) return;
  if (!question || question.length > input.maxLength) {
    message.textContent = 'Please ask a question of up to 500 characters.';
    input.focus();
    return;
  }
  stopSpeaking();
  waiting = true;
  updateControls();
  message.textContent = 'Checking the evidence…';
  try {
    const response = await fetch('/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }),
    });
    if (!response.ok) throw new Error('Request failed');
    message.textContent = '';
    showAnswer(await response.json());
    input.value = '';
  } catch {
    message.textContent = 'Could not get an answer. Please try again.';
  } finally {
    waiting = false;
    updateControls();
  }
});

function submitQuestion(text) {
  input.value = text;
  form.requestSubmit();
}
function bindQuestion(button) {
  button.addEventListener('click', () => submitQuestion(button.dataset.question));
}
for (const button of form.querySelectorAll('.suggestion')) bindQuestion(button);

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition) {
  const recognition = new Recognition();
  recognition.lang = 'en-US';
  mic.hidden = false;
  let transcript = '';
  mic.addEventListener('click', () => {
    if (listening) {
      recognition.stop();
      return;
    }
    stopSpeaking();
    transcript = '';
    message.textContent = '';
    try {
      recognition.start();
      listening = true;
      updateControls();
    } catch {
      message.textContent = 'Could not start listening. Please type your question.';
    }
  });
  recognition.onresult = (event) => { transcript = event.results[0][0].transcript.trim(); };
  recognition.onerror = () => {
    message.textContent = 'Could not hear a question. Check microphone access or type instead.';
  };
  recognition.onend = () => {
    listening = false;
    updateControls();
    if (transcript) submitQuestion(transcript);
    else if (!message.textContent) message.textContent = 'No speech detected. Please try again.';
  };
}
`;

export const CALL_PAGE_STYLE = `
:root {
  color-scheme: light dark;
  --page: #f7f7f5;
  --card: #ffffff;
  --ink: #1d1d1f;
  --muted: #555b66;
  --accent: #3b5bdb;
  --on-accent: #ffffff;
  --line: #dedfe4;
  --control: #787e8b;
  --tint: #e8edff;
  --green: #16583b;
  --mint: #e2f5eb;
  --amber: #714200;
  --gold: #fff0cf;
}
@media (prefers-color-scheme: dark) {
  :root {
    --page: #111315;
    --card: #1b1e21;
    --ink: #e8e8e6;
    --muted: #b2b8c2;
    --accent: #8ea2ff;
    --on-accent: #111315;
    --line: #353a41;
    --control: #878f9e;
    --tint: #292f4a;
    --green: #9ee7bf;
    --mint: #15392b;
    --amber: #ffda91;
    --gold: #443116;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0 auto;
  width: min(42rem, 100% - 2rem);
  padding: clamp(1.5rem, 5vw, 3.5rem) 0 3rem;
  background: var(--page);
  color: var(--ink);
  font: 1rem/1.5 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  overflow-wrap: anywhere;
}
h1, h2, p, ol { margin: 0; }
h1, h2 { line-height: 1.2; letter-spacing: -.035em; }
h1 { font-size: clamp(2rem, 6vw, 2.75rem); }
h2 { font-size: 1.4rem; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
header { margin-bottom: 1.25rem; }
header .row { gap: .6rem 1rem; }
header p { margin-top: .35rem; }
.muted, .sources, .heard { color: var(--muted); font-size: .875rem; }
.pill {
  display: inline-block;
  border-radius: 2rem;
  padding: .3rem .8rem;
  font-size: .8125rem;
  font-weight: 650;
  background: var(--tint);
}
.backed { color: var(--green); background: var(--mint); }
.unknown { color: var(--amber); background: var(--gold); }
.card {
  padding: clamp(1rem, 4vw, 1.65rem);
  border: 1px solid var(--line);
  border-radius: 1.25rem;
  background: var(--card);
  box-shadow: 0 3px 12px #00000008;
}
#briefing { font-size: 1.25rem; line-height: 1.6; margin-bottom: 1.1rem; }
#briefing-sources { margin-top: 1rem; }
button, input {
  min-height: 44px;
  font: inherit;
  border: 1px solid var(--control);
  border-radius: .75rem;
  background: var(--card);
  color: inherit;
}
button { padding: .6rem 1.25rem; font-weight: 600; cursor: pointer; }
.primary, #mic[aria-pressed="true"] {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
}
#play:not(:disabled)::before {
  content: '';
  display: inline-block;
  margin-right: .65rem;
  border: .4rem solid transparent;
  border-right: 0;
  border-left: .65rem solid currentColor;
}
#play[aria-pressed="true"]:not(:disabled)::before { border: .4rem solid currentColor; }
button:disabled { background: var(--page); border-color: var(--line); color: var(--muted); cursor: default; }
button:enabled:hover { text-decoration: underline; text-underline-offset: .2em; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
form { margin-top: 1.75rem; display: grid; gap: .9rem; }
input { width: 100%; min-width: 0; padding: .75rem 1rem; font-size: 1.1rem; }
#suggestions { gap: .5rem; }
.suggestion { border-radius: 2rem; padding: .5rem .85rem; font-size: .9375rem; font-weight: 500; }
#status:not(:empty) { margin-top: 1rem; font-weight: 600; }
#answers { list-style: none; padding: 0; }
#answers li { margin-top: 1.25rem; scroll-margin-block: 1rem; }
.heard { font-style: italic; }
.answer { font-size: 1.125rem; line-height: 1.6; margin: .6rem 0 1rem; }
.sources { gap: .4rem; margin-bottom: 1rem; }
.source { min-height: 2rem; border-radius: 2rem; padding: .2rem .65rem; font-size: .8125rem; color: var(--accent); }
code { font: .8125rem/1.6 ui-monospace, monospace; background: var(--page); padding: .15rem .45rem; border-radius: .4rem; }
`;
