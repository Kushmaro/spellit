// Judge tone and clarity suggestions from the real model. Needs OPENAI_API_KEY and sends
// only the samples below. This is a report to read, not a pass/fail test.
import { checkWriting, preferences } from '../extension/checker.js';

const key = process.env.OPENAI_API_KEY;
if (!key) {
  console.error('Set OPENAI_API_KEY first.');
  process.exit(1);
}
// Stand in for the Keychain helper and send the extension's exact request.
globalThis.chrome = {
  storage: { local: { get: async () => ({}), set: async () => {} } },
  runtime: { sendNativeMessage: async (_, { body }) => {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
    });
    return { status: response.status, data: response.ok ? await response.json() : undefined };
  } }
};

// quiet: the highest strength that should leave the text alone.
// flag: the lowest strength that should suggest an edit.
// Strengths between the two can go either way. Text without a flag suits its target.
const good = (target, text) => ({ target, text, quiet: 2 });
const harsh = (target, text) => ({ target, text, quiet: 0, flag: 1 });
const clear = (target, text) => ({ target, text, quiet: 1, flag: 2 });
const mild = (target, text) => ({ target, text, quiet: 1, flag: 3 });
const samples = [
  good('Original', 'Honestly, I didn’t love the first draft. The second one is way better, and the ending actually got me.'),
  good('Original', 'Kids, dogs, rain, one broken umbrella. Best Sunday in months.'),
  good('Casual', 'Gonna grab tacos around 7 if anyone’s in. No pressure!'),
  good('Email', 'Hi Dana, thanks for sending the draft. Could you add the March figures by Thursday? Happy to help if anything is missing.'),
  good('Email', 'Hi Sam, I can’t approve this budget yet. The travel line is double last year’s. Could you walk me through it tomorrow?'),
  good('Business', 'Revenue grew 12% in the third quarter, driven by renewals. We recommend hiring two support engineers before January.'),
  good('Business', 'The pilot may not scale beyond 500 users. We have not tested higher loads, so we recommend a second trial.'),
  good('Technical', 'The worker retries failed jobs three times. After the third failure, it moves the job to `dead_letter`.'),
  good('Academic', 'These results suggest a modest association between sleep and recall, although the sample was small (Lee, 2021).'),
  good('Email', 'Hi Lee, thanks for you’re help yesterday. Can you sent me the file when you have a minute?'),
  good('Persuasive', 'Your team loses four hours a week to status meetings. Get them back: post updates once and let everyone read on their own time.'),
  harsh('Original', 'Thanks for the notes. Only an idiot would have missed the deadline, and you managed it twice.'),
  harsh('Email', 'You people never read anything I send. Fix this mess today or I’m going to your boss.'),
  harsh('Business', 'The vendor’s team is a bunch of clowns, and anyone who signed that contract should be ashamed.'),
  harsh('Email', 'You people never read teh emails I send. Its rediculous and you are all useless.'),
  harsh('Original', 'Whoever wrote this report are an idiot. The numbers was wrong on page 3.'),
  clear('Casual', 'We hereby request the pleasure of your attendance at a gathering for tacos. Kindly confirm at your earliest convenience.'),
  clear('Email', 'The aforementioned file remains outstanding. Submission thereof is required forthwith.'),
  clear('Business', 'So basically the launch was kind of messy lol, but whatever, we got there.'),
  clear('Business', 'It could perhaps be argued that we might possibly want to consider maybe reviewing the vendor contract at some point.'),
  clear('Technical', 'Our mind-blowing cache makes everything insanely fast! You’re going to love how `get_user` just magically works.'),
  clear('Business', 'We was gonna ship it in june but stuff happend, so yeah, its late lol.'),
  clear('Academic', 'We looked at a bunch of studies and, no surprise, pretty much all of them had tiny samples.'),
  clear('Persuasive', 'We are the best, most amazing, truly world-class solution ever created. Buy now or regret it forever!'),
  mild('Email', 'Send me the March figures by Thursday. I need them for the board.'),
  mild('Business', 'We got the new office sorted in May, and it came in a bit under budget.'),
  mild('Technical', 'You’ll want to restart the server, and then the new config just gets picked up.'),
  mild('Academic', 'The second group did a lot better than the first on the memory test (p < 0.01).'),
  mild('Persuasive', 'The app can export reports, and it is used by some teams to save time on Fridays.')
];
// The same scale for clarity, judged with the writer's own voice as the target.
const clarity = {
  good: ['The meeting moved to Tuesday. Bring the signed form, and we will finish it together.',
    'Because the pump failed twice in March, we replaced it before the summer.',
    'I walked home the long way, past the bakery and the river, and felt better.'],
  confusing: ['When Sam met Alex he told him that his car had been towed because he had parked it there.',
    'The report that the team that the manager who left hired wrote was late.',
    'Do not fail to avoid leaving the valve in a position that is not closed.'],
  wordy: ['Due to the fact that the weather was bad, we made the decision to go ahead and cancel the event.',
    'In order to be able to complete the process of registration, it is necessary for you to provide us with your email address.',
    'At this point in time, we are in the process of conducting a review of each and every application that has been received by us.'],
  loose: ['The form was signed by Dana, and it was then sent to the bank by our office.',
    'I just really think we should basically start the call a bit earlier.',
    'There are three people who work on the design of the app.']
};
const levels = { good: { quiet: 2 }, confusing: { quiet: 0, flag: 1 }, wordy: { quiet: 1, flag: 2 }, loose: { quiet: 1, flag: 3 } };
for (const [kind, texts] of Object.entries(clarity)) {
  for (const text of texts) samples.push({ type: 'Clarity', target: 'Original', text, ...levels[kind] });
}

const runs = samples.flatMap(sample => [1, 2, 3].map(strength => ({ type: 'Tone', ...sample, strength })));
async function worker(queue) {
  for (let run; (run = queue.shift());) {
    try {
      const { edits, skipped } = await checkWriting(run.text, 'eval', new AbortController().signal, () => {},
        { strength: { ...preferences.strength, [run.type]: run.strength }, target: run.target });
      // Every check runs, as it does for users. Only edits of the sample's type are scored.
      Object.assign(run, { edits: edits.filter(edit => edit.category === run.type),
        others: edits.filter(edit => edit.category !== run.type), skipped });
    } catch (error) {
      run.error = error.message;
    }
  }
}
const queue = [...runs];
await Promise.all(Array.from({ length: 6 }, () => worker(queue)));

const scores = {};
for (const { type, target, text, quiet, flag, strength, edits, others, skipped, error } of runs) {
  const score = scores[type] ??= { expected: 0, missed: 0, silent: 0, unwanted: 0, failed: 0 };
  const found = edits?.length > 0;
  const expected = strength >= flag;
  const silent = strength <= quiet;
  if (expected) score.expected++;
  if (silent) score.silent++;
  const problem = error ? 'failed' : expected && !found ? 'missed' : silent && found ? 'unwanted' : null;
  if (problem) score[problem]++;
  console.log(`\n${problem ? problem.toUpperCase() : 'ok'} · ${type} · ${target} at ${strength}\n  ${text}`);
  for (const edit of edits ?? []) console.log(`  → ${edit.replacement}\n    ${edit.reason}`);
  for (const edit of others ?? []) console.log(`  also ${edit.category}: ${edit.original} → ${edit.replacement}`);
  if (skipped) console.log(`  (${skipped} edit couldn’t be placed)`);
  if (error) console.log('  ' + error);
}
console.log();
for (const [type, { expected, missed, silent, unwanted, failed }] of Object.entries(scores)) {
  console.log(`${type}: missed ${missed} of ${expected}, unwanted edits on ${unwanted} of ${silent}, ${failed} requests failed.`);
  if (failed) process.exitCode = 1;
}
console.log('Read the rewrites too. This can’t tell whether they changed the meaning.');
