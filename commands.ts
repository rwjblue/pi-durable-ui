import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { CombinedAutocompleteProvider, fuzzyFilter, Input, SelectList, truncateToWidth, wrapTextWithAnsi,
  type Editor, type KeybindingDefinitions, type KeybindingsManager, type SelectItem, type SelectListTheme } from "@earendil-works/pi-tui";
import type { Action, ControlAction, ConversationControls, ModelRef } from "./adapter.ts";
import { clean } from "./transcript.ts";

declare module "@earendil-works/pi-tui" {
  interface Keybindings {
    "durable.selectModel": true;
    "durable.cycleModel": true;
    "durable.previousModel": true;
    "durable.cycleThinking": true;
    "durable.followUp": true;
  }
}

type Panel = { handleInput(key: string): void; render(width: number, room: number, focused: boolean): string[] };
type CommandOptions = {
  cwd: string;
  access?: string | undefined;
  editor: Pick<Editor, "getExpandedText" | "setAutocompleteProvider">;
  keys: Pick<KeybindingsManager, "matches">;
  theme: SelectListTheme;
  controls: () => ConversationControls | undefined;
  apply: (snapshot: ConversationControls, action: ControlAction, draft?: string) => void;
  perform: (action: Action) => void;
  status: (value: string) => void;
  lastAnswer: () => string;
  quit: () => void;
};

export const modelName = ({ provider, id }: ModelRef) => `${provider}/${id}`;
const sameModel = (a: ModelRef, b: ModelRef) => a.provider === b.provider && a.id === b.id;
const singleLine = (value: string) => clean(value).replaceAll("\n", " ");

const bindings = {
  selectModel: { defaultKeys: "ctrl+l", description: "Select model" },
  cycleModel: { defaultKeys: "ctrl+p", description: "Next model in scope" },
  previousModel: { defaultKeys: "alt+p", description: "Previous model in scope" },
  cycleThinking: { defaultKeys: "shift+tab", description: "Cycle thinking level" },
  followUp: { defaultKeys: "alt+enter", description: "Send or queue follow-up" },
} satisfies KeybindingDefinitions;
const bindingName = <K extends keyof typeof bindings>(name: K): `durable.${K}` => `durable.${name}`;
export const COMMAND_KEYS = Object.fromEntries(Object.entries(bindings).map(([name, binding]) => [`durable.${name}`, binding]));

export function parseCommand(text: string) {
  const [, name, argument] = /^\/([a-z][a-z-]*)(?:[ \t]+([^\n\r]*))?$/i.exec(text.trim()) ?? [];
  return name ? { name: name.toLowerCase(), argument: argument?.trim() ?? "" } : undefined;
}

export function scopedModels(controls: ConversationControls) {
  return (controls.cycleModels ?? []).filter(model => model.provider === controls.model?.provider);
}

export function nextScopedModel(controls: ConversationControls, direction: -1 | 1) {
  const options = scopedModels(controls), model = controls.model;
  if (!model || options.length < 2) return undefined;
  const current = options.findIndex(option => sameModel(option, model));
  if (current < 0) return direction > 0 ? options[0] : options.at(-1);
  return options[(current + direction + options.length) % options.length];
}

function picker(title: string, items: SelectItem[], { current, query = "", keys, theme, onSelect, cancel }: {
  current?: string | undefined; query?: string; keys: CommandOptions["keys"]; theme: SelectListTheme;
  onSelect: (item: SelectItem) => void; cancel: () => void;
}): Panel {
  const search = new Input({ prompt: "Search: " });
  if (query) search.setValue(query);
  let list: SelectList | undefined, rows = 0;
  function rebuild(preferred: string | undefined) {
    const matches = fuzzyFilter(items, search.getValue().trim(), item => `${item.label} ${item.description ?? ""}`);
    list = new SelectList(matches, rows, { ...theme, noMatch: () => theme.noMatch("  No matches") }, { maxPrimaryColumnWidth: 68 });
    const index = matches.findIndex(item => item.value === preferred);
    if (index >= 0) list.setSelectedIndex(index);
    list.onSelect = onSelect;
  }
  const nav = ["tui.select.up", "tui.select.down", "tui.select.pageUp", "tui.select.pageDown", "tui.select.confirm"] as const;
  return {
    handleInput(data) {
      if (keys.matches(data, "tui.select.cancel")) cancel();
      else if (!rows) return;
      else if (nav.some(key => keys.matches(data, key))) list?.handleInput(data);
      else {
        const before = search.getValue();
        search.handleInput(data);
        if (search.getValue() !== before) rebuild(current);
      }
    },
    render(width, room, focused) {
      const visibleRows = width >= 24 ? Math.min(8, Math.max(0, room - 4)) : 0;
      const label = (value: string) => theme.selectedText(truncateToWidth(value, width));
      if (visibleRows !== rows) {
        rows = visibleRows;
        rebuild(list?.getSelectedItem()?.value ?? current);
      }
      if (!rows) return [label("Resize · Esc closes selector")];
      search.focused = focused;
      return [label(title), ...search.render(width), ...(list?.render(width) ?? []), label("Enter select · Esc cancel")];
    },
  };
}

export function createCommands({ cwd, access, editor, keys, theme, controls, apply, perform, status, lastAnswer, quit }: CommandOptions) {
  let panel: Panel | undefined;
  function cancel() { panel = undefined; }
  function choose(snapshot: ConversationControls, action: ControlAction) { cancel(); apply(snapshot, action); }
  function chooseModel(snapshot: ConversationControls, model: ModelRef | undefined) {
    if (model) choose(snapshot, { type: "model", provider: model.provider, id: model.id });
  }
  function selectModel(snapshot: ConversationControls, query: string) {
    const { models, model: current } = snapshot;
    if (!models?.length || !current) return;
    const exact = query && models.find(model => modelName(model) === query);
    if (exact) { chooseModel(snapshot, exact); return; }
    const items = models.map((model, index) => ({ value: String(index), label: singleLine(modelName(model)),
      ...(model.label === undefined ? {} : { description: singleLine(model.label) }) }));
    panel = picker("Select model", items, { current: String(models.findIndex(model => sameModel(model, current))),
      query, keys, theme, cancel, onSelect: item => chooseModel(snapshot, models[Number(item.value)]) });
  }
  function selectThinking(snapshot: ConversationControls, level: string) {
    const { model, thinkingLevels } = snapshot;
    if (!model || !thinkingLevels?.length) return;
    const select = (value: string) => {
      const match = thinkingLevels.find(candidate => candidate === value);
      if (match) choose(snapshot, { type: "thinking", thinkingLevel: match });
      else status(`Available thinking levels: ${thinkingLevels.join(", ")}.`);
    };
    if (level) select(level.toLowerCase());
    else panel = picker("Thinking level", thinkingLevels.map(value => ({ value, label: singleLine(value) })),
      { current: model.thinkingLevel, keys, theme, cancel, onSelect: item => select(item.value) });
  }
  function info(title: string, lines: string[]) {
    let start = 0, page = 1;
    panel = {
      handleInput(key) {
        if (keys.matches(key, "tui.select.cancel")) cancel();
        else if (keys.matches(key, "tui.select.up")) start--;
        else if (keys.matches(key, "tui.select.down")) start++;
        else if (keys.matches(key, "tui.select.pageUp")) start -= page;
        else if (keys.matches(key, "tui.select.pageDown")) start += page;
      },
      render(width, room) {
        if (room < 3) return [theme.selectedText(truncateToWidth("Resize · Esc close", width))];
        const rows = lines.flatMap(line => wrapTextWithAnsi(singleLine(line), width));
        page = room - 2;
        start = Math.max(0, Math.min(start, rows.length - page));
        return [theme.selectedText(truncateToWidth(title, width)), ...rows.slice(start, start + page),
          theme.description(truncateToWidth(rows.length > page ? "↑/↓ scroll · Esc close" : "Esc close", width))];
      },
    };
  }
  function session({ session, model }: ConversationControls) {
    if (!session) return;
    info("Durable conversation", [
      `ID: ${session.id}`, `Directory: ${cwd}`, ...(access ? [`Access: ${access}`] : []),
      ...(model ? [`Model: ${modelName(model)}`, `Thinking: ${model.thinkingLevel ?? "unknown"}`] : []),
      ...(session.state ? [`State: ${session.state}`] : []),
      ...(session.queued !== undefined ? [`Queued inputs: ${session.queued}`] : []),
      ...(session.tokens !== undefined ? [`Recorded model tokens: ${session.tokens.toLocaleString()}`] : []),
    ]);
  }
  function help(snapshot: ConversationControls) {
    info("Available commands and keys", [
      ...available(snapshot).map(({ name, description, argumentHint }) => `/${name}${argumentHint ? ` ${argumentHint}` : ""} · ${description}`),
      "Tab · Complete commands", "Shift+Enter or Ctrl+J · Insert newline", "Ctrl+O · Toggle tool output",
      "PgUp/PgDn · Scroll transcript", "Ctrl+D on empty editor · Detach",
      ...shortcuts.filter(({ enabled }) => enabled(snapshot)).map(({ key }) => `${bindings[key].defaultKeys} · ${bindings[key].description}`),
    ]);
  }
  const enabled = {
    model: (snapshot: ConversationControls) => Boolean(snapshot.model && snapshot.models?.length),
    thinking: (snapshot: ConversationControls) => Boolean(snapshot.model && snapshot.thinkingLevels?.length),
    cycle: (snapshot: ConversationControls) => Boolean(snapshot.model && scopedModels(snapshot).length > 1),
  };
  type Handler = { enabled?: (snapshot: ConversationControls) => boolean | undefined;
    run: (snapshot: ConversationControls, argument: string) => void };
  const commands: (Handler & { name: string; description: string; argumentHint?: string })[] = [
    { name: "model", description: "Select conversation model", argumentHint: "[provider/id]", enabled: enabled.model, run: selectModel },
    { name: "thinking", description: "Select thinking level", argumentHint: "[level]", enabled: enabled.thinking, run: selectThinking },
    { name: "compact", description: "Summarize earlier context (model request)", argumentHint: "[instructions]",
      enabled: snapshot => snapshot.compact, run: (snapshot, instructions) => apply(snapshot, { type: "compact", instructions }) },
    { name: "session", description: "Show conversation information", enabled: snapshot => snapshot.session !== undefined, run: session },
    { name: "copy", description: "Copy last completed answer", run: () => {
      const text = lastAnswer();
      if (!text) status("No completed assistant answer to copy.");
      else perform(async () => { await copyToClipboard(text); return "Copied assistant answer."; });
    } },
    { name: "help", description: "Show available commands and keys", run: help },
    { name: "hotkeys", description: "Show available commands and keys", run: help },
    { name: "quit", description: "Detach this terminal client", run: quit },
    { name: "detach", description: "Detach this terminal client", run: quit },
  ];
  const shortcuts: (Required<Handler> & { key: keyof typeof bindings })[] = [
    { key: "selectModel", enabled: enabled.model, run: snapshot => selectModel(snapshot, "") },
    { key: "cycleModel", enabled: enabled.cycle, run: snapshot => chooseModel(snapshot, nextScopedModel(snapshot, 1)) },
    { key: "previousModel", enabled: enabled.cycle, run: snapshot => chooseModel(snapshot, nextScopedModel(snapshot, -1)) },
    { key: "cycleThinking", enabled: enabled.thinking, run: snapshot => {
      const { model, thinkingLevels: levels } = snapshot;
      if (!model || !levels?.length) return;
      if (levels.length === 1) status(`Only ${levels[0]} is available for this model.`);
      else {
        const current = model.thinkingLevel === undefined ? -1 : levels.indexOf(model.thinkingLevel);
        const thinkingLevel = levels[(current + 1) % levels.length];
        if (thinkingLevel) choose(snapshot, { type: "thinking", thinkingLevel });
      }
    } },
    { key: "followUp", enabled: snapshot => snapshot.followUp, run: snapshot => {
      const draft = editor.getExpandedText();
      const content = draft.trim();
      if (parseCommand(content)) status("Use Enter to run a command.");
      else if (content) apply(snapshot, { type: "followUp", content }, draft);
    } },
  ];
  const available = (snapshot: ConversationControls) => commands.filter(command => !command.enabled || command.enabled(snapshot));
  const completion = new CombinedAutocompleteProvider([], cwd);
  editor.setAutocompleteProvider({
    async getSuggestions(lines, row, col, options) {
      const snapshot = controls();
      // Restrict Pi completion to slash commands; never enumerate the client's filesystem for a host's cwd.
      const line = lines[row];
      if (!snapshot || lines.length !== 1 || line === undefined || !/^\s*\/[a-z-]*$/i.test(line.slice(0, col))) return null;
      return new CombinedAutocompleteProvider(available(snapshot), cwd).getSuggestions(lines, row, col, { ...options, force: false });
    },
    applyCompletion: (...args) => completion.applyCompletion(...args),
  });
  return {
    get active() { return Boolean(panel); }, cancel,
    render: (...args: Parameters<Panel["render"]>) => panel?.render(...args),
    input(key: string) {
      if (panel) { panel.handleInput(key); return true; }
      const snapshot = controls();
      const shortcut = snapshot && shortcuts.find(binding => binding.enabled(snapshot) && keys.matches(key, bindingName(binding.key)));
      if (!snapshot || !shortcut) return false;
      shortcut.run(snapshot, "");
      return true;
    },
    submit(text: string) {
      const snapshot = controls();
      const parsed = snapshot && parseCommand(text);
      if (!snapshot || !parsed) return false;
      const command = available(snapshot).find(({ name }) => name === parsed.name);
      if (!command) status(`/${parsed.name} is not available here. See /help.`);
      else if (parsed.argument && !command.argumentHint) status(`Usage: /${parsed.name}`);
      else command.run(snapshot, parsed.argument);
      return true;
    },
  };
}
