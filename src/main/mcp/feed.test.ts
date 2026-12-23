import { describe, it, expect } from 'vitest';
import type { McpCommandEvent } from '../../shared/types';
import { createCommandFeed, MAX_SHOWN, visibleCommand } from './feed';

const web01 = { id: 'p1', name: 'web01' };
const db01 = { id: 'p2', name: 'db01' };
const ok = { code: 0, stdout: '', stderr: '' };

function setup(over: { enabled?: () => boolean; target?: (previous: number | undefined) => number | null } = {}) {
  const sent: Array<{ wcId: number; event: McpCommandEvent }> = [];
  let clock = 0;
  const feed = createCommandFeed({
    enabled: () => true,
    target: (previous) => previous ?? 1,
    send: (wcId, event) => sent.push({ wcId, event }),
    now: () => clock,
    ...over,
  });
  // eslint-disable-next-line no-control-regex
  const text = () => sent.map((s) => s.event.text.replace(/\x1b\[[?!]?[0-9;]*[a-z]/gi, '')).join('');
  return { feed, sent, text, tick: (ms: number) => (clock += ms) };
}

describe('command feed', () => {
  it('sends each piece of output as it arrives, between the command and its exit code', () => {
    const { feed, sent, text, tick } = setup();
    const run = feed.start(web01, 'df -h')!;
    expect(sent.map((s) => s.event.kind)).toEqual(['start']);
    run.data('one\n');
    expect(sent).toHaveLength(2);
    run.data('two');
    tick(400);
    run.end(ok);
    expect(text()).toMatch(/^\d\d:\d\d:\d\d \$ df -h\none\ntwo\n\[exit 0, 0\.4 s\]\n\n$/);
  });

  it('holds a second command on the same session until the first has finished', () => {
    const { feed, sent, text } = setup();
    const a = feed.start(web01, 'first')!;
    const b = feed.start(web01, 'second')!;
    const c = feed.start(web01, 'third')!;
    b.data('from second\n');
    b.end(ok);
    c.data('from third\n');
    a.data('from first\n');
    expect(text()).not.toContain('second');
    a.end(ok);
    expect(text()).toMatch(/first\nfrom first\n\[exit 0.*\n\n.*second\nfrom second\n\[exit 0.*\n\n.*third\nfrom third\n$/);
    c.data('live again\n');
    expect(sent.at(-1)!.event.text).toBe('live again\n');
  });

  it('shows different sessions side by side', () => {
    const { feed, sent } = setup();
    feed.start(web01, 'a');
    feed.start(db01, 'b');
    expect(sent.map((s) => s.event.profileId)).toEqual(['p1', 'p2']);
  });

  it('shows nothing when switched off or with no window', () => {
    expect(setup({ enabled: () => false }).feed.start(web01, 'ls')).toBeNull();
    expect(setup({ target: () => null }).feed.start(web01, 'ls')).toBeNull();
  });

  it('asks for the same window again for the next command', () => {
    const asked: Array<number | undefined> = [];
    const { feed } = setup({ target: (previous) => (asked.push(previous), 7) });
    feed.start(web01, 'ls')!.end(ok);
    feed.start(web01, 'ls');
    expect(asked).toEqual([undefined, 7]);
  });

  it('says when a command was stopped or could not run', () => {
    const { feed, text } = setup();
    feed.start(web01, 'sleep 99')!.end({ ...ok, code: -1, timedOut: true });
    feed.start(web01, 'ls')!.end(new Error('No ssh binary found.'));
    expect(text()).toContain('[stopped by its time limit');
    expect(text()).toContain('[could not run: No ssh binary found.]');
  });

  it('stops showing a flood of output, but still shows how it ended', () => {
    const { feed, sent, text } = setup();
    const run = feed.start(web01, 'yes')!;
    run.data('y'.repeat(MAX_SHOWN + 10));
    const before = sent.length;
    run.data('more');
    expect(sent).toHaveLength(before);
    run.end(ok);
    expect(text()).toContain('[too much output, the rest is not shown]\n[exit 0');
  });

  it('spells out control characters so a command cannot hide part of itself', () => {
    expect(visibleCommand('ls\x1b[2K\rrm x\nid')).toBe('ls\\x1b[2K\\x0drm x\nid');
  });
});
