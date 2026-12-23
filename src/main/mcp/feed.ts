import type { McpCommandEvent } from '../../shared/types';
import type { RunResult } from '../transfer';

// Shows what run_command does as it happens, in a read-only "AI: name" tab. One command
// is shown at a time per session: AI tools often run several at once, and mixing their
// output would make it unreadable, so the others are held back until their turn.

export interface CommandFeedDeps {
  /** The Settings tick box, read when each command starts. */
  enabled(): boolean;
  /** The window to show a session's commands in, given the one used last; null when there is none. */
  target(previous: number | undefined): number | null;
  send(wcId: number, event: McpCommandEvent): void;
  now(): number;
}

export interface CommandRun {
  data(chunk: string): void;
  /** The command finished, or could not be started at all. */
  end(result: RunResult | Error): void;
}

/** Most of one command's output the tab will take; the AI still gets the end of it. */
export const MAX_SHOWN = 2_000_000;

const GREY = '\x1b[90m';
const RESET = '\x1b[0m';
/** Undo what the output may have left behind: alternate screen, colours, scroll region, visible cursor. */
const CLEAN_UP = '\x1b[?47l\x1b[!p\x1b[0m\x1b[?25l';

/** The command exactly as given, with control characters spelled out so none of it can hide. */
export function visibleCommand(command: string): string {
  return command
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

function outcome(result: RunResult | Error, ms: number): string {
  if (result instanceof Error) return `could not run: ${result.message}`;
  const seconds = `${(ms / 1000).toFixed(1)} s`;
  return result.timedOut ? `stopped by its time limit, ${seconds}` : `exit ${result.code}, ${seconds}`;
}

interface Run {
  wcId: number;
  /** Events waiting for the commands before this one. */
  held: McpCommandEvent[];
  ended: boolean;
}

export function createCommandFeed(deps: CommandFeedDeps) {
  /** Per session, the commands not fully shown yet; the first is the one on screen. */
  const queues = new Map<string, Run[]>();
  const lastWindow = new Map<string, number>();

  const emit = (profileId: string, run: Run, event: McpCommandEvent): void => {
    if (queues.get(profileId)?.[0] === run) deps.send(run.wcId, event);
    else run.held.push(event);
  };

  /** Drop finished commands from the front and let the next one through. */
  const advance = (profileId: string): void => {
    const queue = queues.get(profileId);
    while (queue?.[0]?.ended) {
      queue.shift();
      const next = queue[0];
      if (!next) break;
      for (const event of next.held.splice(0)) deps.send(next.wcId, event);
    }
    if (queue?.length === 0) queues.delete(profileId);
  };

  return {
    /** A command is starting; null when it should not be shown. */
    start(profile: { id: string; name: string }, command: string): CommandRun | null {
      if (!deps.enabled()) return null;
      const wcId = deps.target(lastWindow.get(profile.id));
      if (wcId === null) return null;
      lastWindow.set(profile.id, wcId);

      const run: Run = { wcId, held: [], ended: false };
      const queue = queues.get(profile.id) ?? [];
      queue.push(run);
      queues.set(profile.id, queue);

      const startedAt = deps.now();
      const time = new Date(startedAt).toLocaleTimeString('en-GB');
      let shown = 0;
      let atLineStart = true;
      emit(profile.id, run, {
        kind: 'start',
        profileId: profile.id,
        name: profile.name,
        text: `${GREY}${time}${RESET} \x1b[1m$ ${visibleCommand(command)}${RESET}\n`,
      });

      return {
        data(chunk) {
          if (run.ended || !chunk || shown >= MAX_SHOWN) return;
          const text = chunk.slice(0, MAX_SHOWN - shown);
          shown += text.length;
          atLineStart = text.endsWith('\n');
          emit(profile.id, run, { kind: 'data', profileId: profile.id, text });
          if (shown < MAX_SHOWN) return;
          emit(profile.id, run, { kind: 'data', profileId: profile.id, text: `${CLEAN_UP}\n${GREY}[too much output, the rest is not shown]${RESET}\n` });
          atLineStart = true;
        },
        end(result) {
          if (run.ended) return;
          const text = `${CLEAN_UP}${atLineStart ? '' : '\n'}${GREY}[${outcome(result, deps.now() - startedAt)}]${RESET}\n\n`;
          emit(profile.id, run, { kind: 'end', profileId: profile.id, text });
          run.ended = true;
          advance(profile.id);
        },
      };
    },
  };
}

export type CommandFeed = ReturnType<typeof createCommandFeed>;
