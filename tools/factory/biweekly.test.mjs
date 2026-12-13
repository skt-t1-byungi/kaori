import test from 'node:test';
import assert from 'node:assert/strict';
import { promote } from './biweekly.mjs';

test('the hosted release pushes only a verified deployment and compensates when verification or push fails', async () => {
  for (const failure of ['deploy', 'verify', 'push', null]) {
    const calls = [];
    const step = name => async () => {
      calls.push(name);
      if (name === failure) throw new Error(name);
    };
    const run = promote({ deploy: step('deploy'), verify: step('verify'), push: step('push'), rollback: step('rollback') });
    if (failure) await assert.rejects(run, { message: failure });
    else await run;
    assert.deepEqual(calls, failure === 'deploy' ? ['deploy', 'rollback'] :
      failure === 'verify' ? ['deploy', 'verify', 'rollback'] :
      failure === 'push' ? ['deploy', 'verify', 'push', 'rollback'] : ['deploy', 'verify', 'push']);
  }
});
