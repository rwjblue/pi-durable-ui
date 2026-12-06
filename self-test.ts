#!/usr/bin/env node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { Api, FauxResponseFactory, Message, Model, Models, ModelThinkingLevel } from "@earendil-works/pi-ai";
import { clampThinkingLevel, createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage as say, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { getAgentDir, hasTrustRequiringProjectResources, loadProjectContextFiles, ModelRuntime,
  ProjectTrustStore, resolveCliModel, resolveModelScopeWithDiagnostics, SettingsManager } from "@earendil-works/pi-coding-agent";
import { CompactionEntry, createRegistry, defineExtension, defineSignal, defineTool, Harness, LiveDoc, type EntryId, type HarnessSettings, type TaskId, type ToolRegistration } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { bool, obj, str } from "@earendil-works/pi-schema";
import { runDurableChat } from "./index.ts";
import { exactJson, fixtureControls, type FixtureModels } from "./self-test-controls.ts";
import type { Approval, ChatSnapshot, DurableChatOptions } from "./adapter.ts";

type Profile = FixtureModels & {
  models: Models; model: Model<Api>; thinkingLevel: ModelThinkingLevel;
  env?: () => NodeExecutionEnv; settings: HarnessSettings;
  instructions?: string; tools?: readonly ToolRegistration[]; theme?: DurableChatOptions["theme"];
};

const usage = `Usage: pi-durable-ui-self-test [--model <pattern> | --offline]

Run a scratch Durable conversation using your Pi profile and local coding tools.
  --model <pattern>  Override the saved model (Pi's provider/model[:thinking] syntax).
  --offline          Use scripted faux models, with no Pi profile or network.
  --help             Show this help.

Connected mode sends prompts and tool results to the selected provider. Its
read, write, edit and bash tools run with your local permissions, like Pi.
Ctrl+D on an empty editor exits and deletes the scratch conversation.`;
let flags: { model?: string; offline?: boolean; help?: boolean };
try {
  ({ values: flags } = parseArgs({ options: { model: { type: "string" }, offline: { type: "boolean" }, help: { type: "boolean" } } }));
  if (flags.help) { console.log(usage); process.exit(0); }
  if (flags.offline && flags.model !== undefined) throw new Error("--offline cannot be combined with --model.");
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Run the self-test in a terminal.");
} catch (err) {
  console.error(`${err instanceof Error ? err.message : String(err)}\n\n${usage}`);
  process.exit(1);
}

// This is a disposable fixture, not a daemon or a host for arbitrary sessions.
const registry = createRegistry();
const decision = defineSignal({ name: "self-test.preview", version: 1, schema: obj({ allow: bool() }) });
let pending: { id: TaskId; args: { title: string }; until: number } | undefined;
const previewTool = defineTool({
  name: "preview_card", description: "Show a harmless fixture card in the terminal.",
  parameters: obj({ title: str() }), callers: ["model"], replay: "safe",
  async execute(args, api, ctx) {
    const answer = await api.readSignal(decision, "preview", ctx);
    if (!answer) {
      const until = api.now() + 5 * 60_000;
      pending = { id: api.taskId, args, until };
      return { kind: "sleep", signals: [decision.key("preview")], until };
    }
    pending = undefined;
    if (answer.kind !== "value" || !answer.value.allow) {
      return { output: [{ type: "text", text: "Fixture preview not approved." }], isError: true };
    }
    for (let i = 1; i <= 14; i++) {
      api.output(`${args.title} · line ${i}\n`);
      await delay(85, undefined, { signal: ctx.abortSignal });
    }
    return {};
  },
});
registry.install(defineExtension({ name: "self-test", tools: [previewTool] }));

function offlineProfile(): Profile {
  const speed = { tokensPerSecond: 18, tokenSize: { min: 2, max: 2 } };
  const faux = fauxProvider({ ...speed, models: [
    { id: "faux-1", name: "Faux model" }, { id: "faux-1-reasoning", name: "Faux reasoning", reasoning: true },
  ] });
  const other = fauxProvider({ ...speed, provider: "faux-other", models: [{ id: "faux-1", name: "Second faux provider" }] });
  const catalog = [...faux.models, ...other.models];
  const model = faux.getModel();
  const models = createModels();
  for (const fixture of [faux, other]) {
    models.setProvider(fixture.provider);
    const respond: FauxResponseFactory = (ctx, options, _state, model) => {
      fixture.appendResponses([respond]);
      return respondTo(ctx.messages, options, model);
    };
    fixture.setResponses([respond]);
  }
  function respondTo(messages: Message[], options: Parameters<FauxResponseFactory>[1], model: Model<Api>) {
    const last = messages.at(-1);
    if (last?.role === "toolResult") return say(last.isError ? "The preview was not shown." : "The preview finished. Ctrl+O expands its output.");
    const prompt = last?.role !== "user" ? "" : typeof last.content === "string" ? last.content :
      last.content.filter(part => part.type === "text").map(part => part.text).join("\n");
    if (prompt.trim().toLowerCase() === "preview") {
      return say([fauxText("I'll show a **fixture card** after you review its exact arguments."),
        fauxToolCall("preview_card", { title: "Sample card" })], { stopReason: "toolUse" });
    }
    return say(`## Durable self-test\n\nRequest: ${model.provider}/${model.id} · thinking ${options?.reasoning ?? "off"}\n\nYou said:\n\n${String(prompt || "(no text)").split("\n").map(line => `> ${line}`).join("\n")}\n\nType \`preview\` to try the harmless approval and tool output.`);
  }
  return { models, model, thinkingLevel: "off", available: () => catalog, cycleModels: faux.models,
    defaultThinking: (_target, current) => current, settings: { compaction: { enabled: false, keepRecentTokens: 200 } } };
}

async function connectedProfile(cwd: string, models: ModelRuntime): Promise<Profile> {
  const agentDir = getAgentDir();
  const settings = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const trusted = new ProjectTrustStore(agentDir).get(cwd) ??
    (settings.getDefaultProjectTrust() === "always" || !hasTrustRequiringProjectResources(cwd));
  settings.setProjectTrusted(trusted);

  const modelError = models.getError();
  if (modelError) console.error(`Pi model configuration: ${modelError}`);
  let model, thinking;
  const patterns = settings.getEnabledModels();
  const { scopedModels, diagnostics } = patterns?.length ? await resolveModelScopeWithDiagnostics(patterns, models) :
    { scopedModels: [], diagnostics: [] };
  for (const { message } of diagnostics) console.error(message);
  if (flags.model !== undefined) {
    const resolved = resolveCliModel({ cliModel: flags.model, modelRuntime: models });
    if (!resolved.model || !models.getModel(resolved.model.provider, resolved.model.id)) {
      throw new Error(resolved.error ?? "Choose a model registered in Pi's catalog or models.json.");
    }
    ({ model, thinkingLevel: thinking } = resolved);
  } else {
    if (scopedModels[0]) ({ model, thinkingLevel: thinking } = scopedModels[0]);
    const provider = settings.getDefaultProvider(), id = settings.getDefaultModel();
    if (!model && provider && id) {
      model = models.getModel(provider, id);
      if (!model || !models.hasConfiguredAuth(provider)) {
        throw new Error(`Pi's saved model ${provider}/${id} is unavailable. Check Pi's connection or select --model; use --offline for the fixture.`);
      }
    }
    model ??= models.getAvailableSnapshot()[0];
  }
  if (!model || !models.hasConfiguredAuth(model.provider)) {
    throw new Error("No usable Pi connection for the selected model. Configure one in Pi, or use --offline.");
  }
  const thinkingLevel = clampThinkingLevel(model, thinking ?? settings.getModelThinkingLevel(model.provider, model.id)
    ?? settings.getDefaultThinkingLevel() ?? "medium");

  registry.install(CodingTools);
  const toolNames = settings.getDefaultTools();
  const allCodingTools = CodingTools.tools ?? [];
  const codingTools = toolNames ? toolNames.flatMap(name => allCodingTools.filter(tool => tool.name === name)) : allCodingTools;
  const tools = [...codingTools, previewTool];
  const thinkingBudgets = settings.getThinkingBudgets();
  const instructions = [
    `You are a coding assistant working in ${cwd}. Only call preview_card when asked to try the approval fixture.`,
    ...loadProjectContextFiles({ cwd, agentDir }).map(({ path, content }) => `## ${path}\n\n${content}`),
  ].join("\n\n");
  const theme = settings.getTheme(), shellPath = settings.getShellPath();
  return { models, model, thinkingLevel, tools, instructions, theme,
    available: () => models.getAvailableSnapshot(), cycleModels: scopedModels.map(({ model }) => model),
    defaultThinking: (target, current) => scopedModels.find(({ model }) => model.provider === target.provider && model.id === target.id)?.thinkingLevel
      ?? settings.getModelThinkingLevel(target.provider, target.id) ?? current,
    env: () => new NodeExecutionEnv({ cwd, ...(shellPath === undefined ? {} : { shellPath }) }),
    settings: {
      stream: { transport: settings.getTransport(), ...(thinkingBudgets ? { thinkingBudgets } : {}) },
      retry: settings.getRetrySettings(), compaction: settings.getCompactionSettings(model),
      steeringMode: settings.getSteeringMode(), followUpMode: settings.getFollowUpMode(),
    },
  };
}

const offline = flags.offline === true;
const scratch = await mkdtemp(join(tmpdir(), "pi-durable-ui-"));
let harness: Harness | undefined, modelRuntime: ModelRuntime | undefined;
try {
  const cwd = offline ? scratch : process.cwd();
  // Share Pi's connection logic without creating a native session or loading its extension runtime.
  modelRuntime = offline ? undefined : await ModelRuntime.create({ allowModelNetwork: false });
  const { models, model: { provider, id }, thinkingLevel, env, settings, instructions, tools, theme, available, cycleModels, defaultThinking } =
    modelRuntime ? await connectedProfile(cwd, modelRuntime) : offlineProfile();
  const liveHarness = await Harness.open(await openNodeSqliteStorage(join(scratch, "session.sqlite")), {
    models, registry, ...(env ? { env } : {}), settings: { ...settings, toolExecution: "sequential" },
  }, context);
  harness = liveHarness;
  const root = await liveHarness.root(context, { agent: { cwd, model: { provider, modelId: id }, thinkingLevel,
    ...(instructions === undefined ? {} : { instructions }), ...(tools ? { tools } : {}),
  } });
  const controls = fixtureControls({ harness: liveHarness, root, context, models, available, cycleModels, defaultThinking });
  const done = Promise.withResolvers<void>();
  const idle = offline ? "Offline fixture · type anything, or preview to try a tool" : "Pi connection · ask a question or try a coding task";
  runDurableChat({ title: "Durable UI self-test", cwd, access: offline ? undefined : "local coding tools", model: { provider, id, thinkingLevel },
    async read(after): Promise<ChatSnapshot> {
      const messages: Message[] = [];
      for (;;) {
        // The numeric adapter cursor comes from EntryRecord.id; advance to its exclusive successor.
        const { items } = await root.entries({ order: "ascending", minEntryId: (after + 1) as EntryId }, 30, undefined, context);
        for (const entry of items) {
          after = entry.id;
          if (entry.model && entry.kind !== CompactionEntry.kind) messages.push(...entry.model);
        }
        if (items.length < 30) break;
      }
      const live = await liveHarness.snapshot(LiveDoc, root.id, context);
      const gate = pending;
      const approval: Approval | undefined = gate && gate.until > Date.now() && live?.tools?.some(slot => slot.taskId === gate.id && slot.status === "sleeping") ? {
        id: gate.id, key: gate.id, title: "Exact arguments · preview_card", deny: true,
        // Preserve invisible characters in model-supplied arguments as visible JSON escapes.
        lines: [
          exactJson(gate.args),
          `Fixture only · expires ${new Date(gate.until).toISOString()}`,
        ],
        submit: allow => root.commit(async tx => {
          const task = await tx.task(gate.id);
          if (task?.state.status !== "sleeping" || gate.until <= Date.now() ||
              await tx.signal(gate.id, decision, "preview", { allow }) !== "delivered") {
            throw new Error("Fixture decision changed or expired; nothing sent.");
          }
          return allow ? "Preview approved." : "Preview denied.";
        }, context),
      } : undefined;
      const failure = live?.run ? undefined : live?.runFailure;
      const compacting = live?.compactions?.length;
      return { cursor: after, messages, partial: live?.generation?.message ?? null, tools: live?.tools ?? [], approval,
        label: approval ? "Waiting for approval: preview_card" : compacting ? "Compacting context…" :
          live?.run ? "Working" : failure ? `Run failed: ${failure.reason}` : idle,
        notice: failure?.detail, controls: await controls.read(after, live),
        program: approval ? { state: "blocked", kind: "permission" } : { state: live?.run || compacting ? "working" : failure ? "error" : "idle" } };
    },
    submit: content => controls.input(content, "steer"),
    close: done.resolve,
  }, { theme });
  await done.promise;
} catch (err) {
  console.error(`Durable UI self-test: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  try { await harness?.close(context); }
  finally {
    await rm(scratch, { recursive: true, force: true });
    await modelRuntime?.settleCredentialWrites();
  }
}
