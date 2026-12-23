import { JsonStore } from './json-store';
import type { Settings } from '../shared/types';
import { parseChannel, parseMode } from './updates/rules';

export const DEFAULT_MCP_PORT = 47823;

export const DEFAULT_SETTINGS: Settings = {
  fontFamily: '"Cascadia Mono", Consolas, "DejaVu Sans Mono", Menlo, monospace',
  fontSize: 14,
  scrollback: 5000,
  updateMode: 'auto',
  updateChannel: 'stable',
  mcpEnabled: false,
  mcpPort: DEFAULT_MCP_PORT,
  mcpShowCommands: true,
};

type Listener = (settings: Settings) => void;

export class SettingsStore {
  private readonly store: JsonStore<Partial<Settings>>;
  private value: Settings = { ...DEFAULT_SETTINGS };
  private readonly listeners = new Set<Listener>();

  constructor(file: string) {
    this.store = new JsonStore<Partial<Settings>>(file);
  }

  async load(): Promise<void> {
    const raw = await this.store.load({});
    this.value = normalise({ ...DEFAULT_SETTINGS, ...raw });
  }

  get(): Settings {
    return { ...this.value };
  }

  async update(patch: Partial<Settings>): Promise<Settings> {
    this.value = normalise({ ...this.value, ...patch });
    await this.store.set(this.value);
    const snapshot = this.get();
    for (const listener of this.listeners) listener(snapshot);
    return snapshot;
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

function normalise(settings: Settings): Settings {
  const out: Settings = { ...settings, updateMode: parseMode(settings.updateMode), updateChannel: parseChannel(settings.updateChannel) };
  if (!out.sshPath?.trim()) delete out.sshPath;
  out.mcpEnabled = out.mcpEnabled === true;
  out.mcpShowCommands = out.mcpShowCommands !== false;
  if (!validPort(out.mcpPort)) out.mcpPort = DEFAULT_MCP_PORT;
  if (typeof out.mcpToken !== 'string' || !out.mcpToken) delete out.mcpToken;
  return out;
}

/** Unprivileged ports only: the MCP server never needs to be admin. */
export function validPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535;
}
