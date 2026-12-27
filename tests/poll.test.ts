import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { StatusChange } from '../src/lifecycle';
import { waitForStatus, watchMarket } from '../src/poll';
import type { SmsMarket } from '../src/types';
import { fakeApi } from './helpers';

const market = (status: string, reason_code: string | null = null, campaigns: { id: string; status: string }[] = []): SmsMarket => ({ country: 'US', number_type: 'TEN_DLC', status, reason_code, compliance: { campaigns } });

// An api that answers from a script. A value that is an Error is thrown.
const scripted = (steps: (SmsMarket | null | Error)[]) => {
  let at = 0;
  return fakeApi({
    getMarket: async () => {
      const step = steps[Math.min(at++, steps.length - 1)];
      if (step instanceof Error) throw step;
      return step ?? null;
    },
  });
};

describe('watchMarket', () => {
  // A sleep that records its argument and aborts the watch after `after` sleeps.
  const rig = (after: number) => {
    const controller = new AbortController();
    const slept: number[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    return {
      controller,
      slept,
      signals,
      sleep: async (ms: number, signal?: AbortSignal) => {
        slept.push(ms);
        signals.push(signal);
        if (slept.length >= after) controller.abort();
      },
    };
  };

  test('reports each change with the market as it reads now, and not the first read', async () => {
    const api = scripted([market('PENDING_REVIEW', 'CHANNEL_009'), market('PENDING_REVIEW', 'CHANNEL_009'), market('PROVISIONING', 'CHANNEL_010'), market('ACTIVE')]);
    const { controller, sleep } = rig(4);
    const seen: [StatusChange[], SmsMarket | null][] = [];
    await watchMarket(api, { signal: controller.signal, sleep, onChange: (changes, now) => void seen.push([changes, now]) });
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[0]?.[0].map((change) => [change.kind, change.from, change.to]), [['market', 'PENDING_REVIEW', 'PROVISIONING']]);
    assert.equal(seen[0]?.[1]?.reason_code, 'CHANNEL_010');
    assert.deepEqual(seen[1]?.[0].map((change) => [change.from, change.to]), [['PROVISIONING', 'ACTIVE']]);
    assert.equal(seen[1]?.[1]?.status, 'ACTIVE');
  });

  test('reports a campaign change', async () => {
    const api = scripted([market('PENDING_REVIEW', 'CHANNEL_009', [{ id: 'c1', status: 'PENDING_REVIEW' }]), market('PENDING_REVIEW', 'CHANNEL_009', [{ id: 'c1', status: 'ACTIVE' }])]);
    const { controller, sleep } = rig(2);
    const kinds: string[] = [];
    await watchMarket(api, { signal: controller.signal, sleep, onChange: (changes) => void kinds.push(...changes.map((change) => `${change.kind}:${change.to}`)) });
    assert.deepEqual(kinds, ['campaign:ACTIVE']);
  });

  test('reports nothing when nothing changes', async () => {
    const api = scripted([market('PENDING_REVIEW', 'CHANNEL_009')]);
    const { controller, sleep, slept } = rig(5);
    let calls = 0;
    await watchMarket(api, { signal: controller.signal, sleep, onChange: () => void calls++ });
    assert.equal(calls, 0);
    assert.equal(slept.length, 5);
  });

  test('sleeps for the interval, 30 seconds by default, and passes the signal', async () => {
    const first = rig(2);
    await watchMarket(scripted([market('ACTIVE')]), { signal: first.controller.signal, sleep: first.sleep, onChange: () => undefined });
    assert.deepEqual(first.slept, [30_000, 30_000]);
    assert.equal(first.signals[0], first.controller.signal);
    const second = rig(1);
    await watchMarket(scripted([market('ACTIVE')]), { signal: second.controller.signal, sleep: second.sleep, intervalMs: 1234, onChange: () => undefined });
    assert.deepEqual(second.slept, [1234]);
  });

  test('survives a read error, reports it, and goes on to report the change', async () => {
    const boom = new Error('connection reset');
    const api = scripted([market('PENDING_REVIEW', 'CHANNEL_009'), boom, market('PROVISIONING', 'CHANNEL_010')]);
    const { controller, sleep } = rig(3);
    const errors: unknown[] = [];
    const changes: StatusChange[][] = [];
    await watchMarket(api, { signal: controller.signal, sleep, onError: (error) => void errors.push(error), onChange: (found) => void changes.push(found) });
    assert.deepEqual(errors, [boom]);
    assert.equal(changes.length, 1);
    assert.deepEqual([changes[0]?.[0]?.from, changes[0]?.[0]?.to], ['PENDING_REVIEW', 'PROVISIONING']);
  });

  test('a read error with no handler is swallowed and the watch goes on', async () => {
    const api = scripted([new Error('down'), market('ACTIVE')]);
    const { controller, sleep, slept } = rig(2);
    await watchMarket(api, { signal: controller.signal, sleep, onChange: () => undefined });
    assert.equal(slept.length, 2);
  });

  test('an error of the change handler is reported and the watch goes on', async () => {
    const api = scripted([market('PENDING_REVIEW'), market('ACTIVE')]);
    const { controller, sleep, slept } = rig(3);
    const errors: unknown[] = [];
    await watchMarket(api, {
      signal: controller.signal,
      sleep,
      onError: (error) => void errors.push(error),
      onChange: () => {
        throw new Error('handler failed');
      },
    });
    assert.equal(errors.length, 2);
    assert.equal(slept.length, 3);
  });

  test('the change handler may be async and is awaited before the next read', async () => {
    const order: string[] = [];
    const api = fakeApi({
      getMarket: async () => {
        order.push('read');
        return order.length > 1 ? market('ACTIVE') : market('PENDING_REVIEW');
      },
    });
    const { controller, sleep } = rig(3);
    await watchMarket(api, {
      signal: controller.signal,
      sleep,
      onChange: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push('handled');
      },
    });
    assert.deepEqual(order, ['read', 'read', 'handled', 'read']);
  });

  test('a signal that is already aborted reads nothing', async () => {
    const controller = new AbortController();
    controller.abort();
    const api = scripted([market('ACTIVE')]);
    await watchMarket(api, { signal: controller.signal, sleep: async () => undefined, onChange: () => undefined });
    assert.equal(api.calls.getMarket, undefined);
  });

  test('reads the country, the type and the profile it is given', async () => {
    const api = scripted([market('ACTIVE')]);
    const { controller, sleep } = rig(1);
    await watchMarket(api, { signal: controller.signal, sleep, country: 'GB', type: 'ALPHANUMERIC', profileId: 'p-1', onChange: () => undefined });
    assert.deepEqual(api.calls.getMarket?.[0], ['GB', 'ALPHANUMERIC', 'p-1']);
  });

  test('defaults to the US TEN_DLC market of the organization', async () => {
    const api = scripted([market('ACTIVE')]);
    const { controller, sleep } = rig(1);
    await watchMarket(api, { signal: controller.signal, sleep, onChange: () => undefined });
    assert.deepEqual(api.calls.getMarket?.[0], ['US', 'TEN_DLC', undefined]);
  });

  test('a market that appears is a change from not held, and one that disappears is a change to not held', async () => {
    const api = scripted([null, market('PROVISIONING', 'CHANNEL_011'), null]);
    const { controller, sleep } = rig(3);
    const moves: (string | null)[][] = [];
    await watchMarket(api, { signal: controller.signal, sleep, onChange: (changes) => void moves.push(...changes.map((change) => [change.from, change.to])) });
    assert.deepEqual(moves, [[null, 'PROVISIONING'], ['PROVISIONING', null]]);
  });

  test('the default sleep ends at once when the signal aborts', async () => {
    const controller = new AbortController();
    const api = scripted([market('ACTIVE')]);
    const started = Date.now();
    const done = watchMarket(api, { signal: controller.signal, intervalMs: 60_000, onChange: () => undefined });
    setTimeout(() => controller.abort(), 30);
    await done;
    assert.ok(Date.now() - started < 2000);
    assert.equal(api.calls.getMarket?.length, 1);
  });
});

describe('waitForStatus', () => {
  // A clock that moves when the sleep is called.
  const clock = () => {
    const state = { t: 1_000_000, slept: [] as number[] };
    return { state, now: () => state.t, sleep: async (ms: number) => {
        state.slept.push(ms);
        state.t += ms;
      },
    };
  };

  test('resolves with the market when its status is one of the wanted ones', async () => {
    const api = scripted([market('PENDING_REVIEW'), market('PROVISIONING', 'CHANNEL_010'), market('ACTIVE')]);
    const c = clock();
    const found = await waitForStatus(api, ['ACTIVE'], { now: c.now, sleep: c.sleep, intervalMs: 100 });
    assert.equal(found?.status, 'ACTIVE');
    assert.deepEqual(c.state.slept, [100, 100]);
  });

  test('any of several statuses ends the wait', async () => {
    const api = scripted([market('PENDING_REVIEW'), market('ACTION_NEEDED', 'CHANNEL_002')]);
    const c = clock();
    const found = await waitForStatus(api, ['ACTIVE', 'ACTION_NEEDED'], { now: c.now, sleep: c.sleep, intervalMs: 100 });
    assert.equal(found?.reason_code, 'CHANNEL_002');
  });

  test('returns null at the timeout, with the injected clock', async () => {
    const api = scripted([market('PENDING_REVIEW')]);
    const c = clock();
    const found = await waitForStatus(api, ['ACTIVE'], { now: c.now, sleep: c.sleep, intervalMs: 300, timeoutMs: 1000 });
    assert.equal(found, null);
    assert.equal(api.calls.getMarket?.length, 4);
    assert.deepEqual(c.state.slept, [300, 300, 300, 300]);
  });

  test('the defaults are 15 seconds apart for 10 minutes', async () => {
    const api = scripted([market('PENDING_REVIEW')]);
    const c = clock();
    assert.equal(await waitForStatus(api, ['ACTIVE'], { now: c.now, sleep: c.sleep }), null);
    assert.equal(api.calls.getMarket?.length, 40);
    assert.ok(c.state.slept.every((ms) => ms === 15_000));
  });

  test('a market that is not there yet is waited for', async () => {
    const api = scripted([null, null, market('ACTIVE')]);
    const c = clock();
    assert.equal((await waitForStatus(api, ['ACTIVE'], { now: c.now, sleep: c.sleep, intervalMs: 10 }))?.status, 'ACTIVE');
  });

  test('reads the US TEN_DLC market of the profile', async () => {
    const api = scripted([market('ACTIVE')]);
    const c = clock();
    await waitForStatus(api, ['ACTIVE'], { now: c.now, sleep: c.sleep, profileId: 'p-9' });
    assert.deepEqual(api.calls.getMarket?.[0], ['US', 'TEN_DLC', 'p-9']);
  });

  test('a status that matches on the first read needs no sleep', async () => {
    const api = scripted([market('ACTIVE')]);
    const c = clock();
    await waitForStatus(api, ['ACTIVE'], { now: c.now, sleep: c.sleep });
    assert.deepEqual(c.state.slept, []);
  });

  test('an aborted signal returns null without a read', async () => {
    const controller = new AbortController();
    controller.abort();
    const api = scripted([market('ACTIVE')]);
    assert.equal(await waitForStatus(api, ['ACTIVE'], { signal: controller.signal }), null);
    assert.equal(api.calls.getMarket, undefined);
  });

  test('aborting during the wait ends it', async () => {
    const controller = new AbortController();
    const api = scripted([market('PENDING_REVIEW')]);
    const found = await waitForStatus(api, ['ACTIVE'], { signal: controller.signal, now: () => 0, sleep: async () => controller.abort(), intervalMs: 1 });
    assert.equal(found, null);
    assert.equal(api.calls.getMarket?.length, 1);
  });

  test('a read error ends the wait with the error', async () => {
    await assert.rejects(waitForStatus(scripted([new Error('down')]), ['ACTIVE'], { now: () => 0, sleep: async () => undefined }), /down/);
  });
});
