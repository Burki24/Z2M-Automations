import test from 'node:test';
import assert from 'node:assert/strict';
import {MessageError} from '../packages/designer/dist/assets/localization.js';
import {runGuidedTransfer} from '../packages/designer/dist/assets/transfer.js';

function fixture({running = false, delayAt, elapsed = 120000, pending = false} = {}) {
  let clock = 0;
  let validations = 0;
  const calls = [];
  const data = {workspaceContext: {systemId: 'synthetic', generation: 1}, configuration: {revision: 3}};
  function record(step) {
    calls.push(step);
    if (step === delayAt) clock = elapsed;
  }
  const options = {
    getData: () => data, now: () => clock, wait: async ms => { clock += ms; },
    reload: async () => { record('reload'); },
    runtime: async (_, action) => {
      record(action);
      return {confirmed: true, executing: running && action === 'status', resumeAfterRestart: false};
    },
    transfer: async (_, action) => {
      if (action === 'validate') validations++;
      record(validations > 1 && action === 'validate' ? 'revalidate' : action);
      if (action === 'store') return {status: 'stored', receiverConfirmed: true, storedRevision: 4};
      return {status: 'validated', canStore: true, pending: pending && action === 'validate'};
    }
  };
  return {options, calls, data};
}

test('no new transfer command at the deadline, including after reload or a confirmed stop', async () => {
  const steps = ['status', 'reload', 'validate', 'deactivate', 'reload', 'revalidate'];
  for (const delayAt of ['status', 'reload', 'validate', 'deactivate', 'revalidate']) {
    const {options, calls} = fixture({running: true, delayAt});
    await assert.rejects(runGuidedTransfer(options), MessageError, delayAt);
    const commands = list => list.filter(step => step !== 'reload');
    assert.deepEqual(commands(calls), commands(steps.slice(0, steps.indexOf(delayAt) + 1)), delayAt);
  }
});

test('a late cached validation result cannot start storage after the last polling wait', async () => {
  const {options, calls, data} = fixture({delayAt: 'validate', elapsed: 119950, pending: true});
  await assert.rejects(runGuidedTransfer(options), MessageError);
  assert.equal(options.now(), 120200);
  assert.deepEqual(calls, ['status', 'reload', 'validate', 'status']);
  assert.deepEqual(data.configuration, {revision: 3});
});

test('a command started just before expiry may finish without being sent again', async () => {
  const before = fixture({delayAt: 'validate', elapsed: 119999});
  assert.equal((await runGuidedTransfer(before.options)).status, 'stored');
  const late = fixture({delayAt: 'store', elapsed: 120001});
  assert.equal((await runGuidedTransfer(late.options)).receiverConfirmed, true);
  for (const {calls} of [before, late]) assert.deepEqual(calls, ['status', 'reload', 'validate', 'store', 'reload']);
});

test('a late refresh after storage must not send another runtime command', async () => {
  const {options, calls, data} = fixture({running: true});
  let clock = 0;
  options.now = () => clock;
  options.reload = async () => { if (data.transfer?.status === 'stored') clock = 120000; };
  await assert.rejects(runGuidedTransfer({...options, resumePrevious: true}));
  assert.deepEqual(calls, ['status', 'validate', 'deactivate', 'revalidate', 'store']);
  assert.equal(data.transfer.receiverConfirmed, true);
});
