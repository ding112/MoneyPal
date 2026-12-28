// 预设生成器：官方 standard 快照 + 固定来源信息 → MoneyPal 完整预设声明（纯内存）。
// 规则：只接受唯一的 preset-standard 插入声明；只应用三项增量；!!js 一律视为不执行标量，
// 交给目标宿主求值。生成结果与相同输入逐字节一致，不读取构建机的时间或目录。
import { Document, isAlias, parseDocument, Pair, Scalar, YAMLMap, YAMLSeq } from "yaml";

// 必须使用完整 tag URI 且不声明 collection，标量标签才会真正参与解析（yaml@2 行为）。
const JS_TAG = { tag: "tag:yaml.org,2002:js", resolve: (value) => value };

// 官方 standard 快照的声明身份。处理官方输入时先按此校验，再应用任何增量。
export const UPSTREAM = Object.freeze({
  declarationId: "preset-standard",
  presetPackage: "@deepseek-ai/dsh-agent-preset",
  configId: "standard",
});

export const MONEY_PAL = Object.freeze({
  declarationId: "preset-dsh-moneypal",
  presetPackage: "@deepseek-ai/dsh-agent-preset",
  presetId: "dsh-moneypal",
  displayName: "MoneyPal",
  description: "MoneyPal 财务工具与完整 DSH 标准能力",
  order: 10,
  timeContextId: "time-context",
  timeContextPackage: "@deepseek-ai/dsh-time-context",
  timeZone: "Asia/Shanghai",
  financePluginId: "dsh-moneypal-readonly",
  financePluginName: "dsh-moneypal/dsh",
});

function fail(message) {
  throw new Error(`预设生成失败：${message}`);
}

// 错误报告用：缺失字段明确标为缺失，其余以 JSON 形式展示实际值。
function show(value) {
  return value === undefined || value === null ? "缺失" : JSON.stringify(value);
}

// 节点不能直接 toString（缺少 Document 层默认选项）；统一用临时 Document 规范化，
// 两侧对比使用同一函数，等价性判断不受影响。
function nodeText(node) {
  return new Document(node).toString({ lineWidth: 0 });
}

// 解析快照或生成结果。任何解析错误与警告（含未识别标签）都视为未知结构并停止。
export function composeDocument(text) {
  const doc = parseDocument(text, { customTags: [JS_TAG] });
  if (doc.errors.length > 0) fail(`YAML 解析错误：${doc.errors[0].message}`);
  if (doc.warnings.length > 0) fail(`YAML 含未识别的结构或标签：${doc.warnings[0].message}`);
  return doc;
}

// 定位唯一的插入声明。standard 快照与生成结果共用同一布局。
export function locateDeclaration(doc, expected) {
  const root = doc.contents;
  if (!root || root.items?.length !== 1) fail("文档根必须是恰好包含一条 insert 声明的序列");
  const inserts = root.items[0].get("insert");
  if (!inserts?.items || inserts.items.length !== 1) fail("insert 必须是恰好包含一条声明的序列");
  const decl = inserts.items[0];
  if (typeof decl.get !== "function") fail("insert 条目必须是映射");
  const declaredId = decl.get("id");
  if (expected && declaredId !== expected) fail(`声明 ID 应为 ${expected}，实际为 ${declaredId}`);
  const config = decl.get("config");
  if (typeof config.get !== "function") fail("声明缺少 config 映射");
  const plugins = config.get("plugins");
  if (!plugins?.items?.length) fail("声明缺少 plugins 序列");
  return { decl, config, plugins };
}

// 别名键在解析为对象时可能覆盖同名字段，按原始键节点检查。
function rejectAliasKeys(mapping, path) {
  for (const { key } of mapping.items) {
    if (isAlias(key)) fail(`${path} 不允许 YAML 别名键 *${key.source}`);
  }
}

// 官方快照专用校验：全部字段检查通过才返回，任何一步失败都报告首个错误的字段路径、
// 期望值与实际值。调用方只有在拿到返回值后才允许执行 decl.set() / config.set()。
export function validateUpstreamDeclaration(doc) {
  const root = doc.contents;
  if (!(root instanceof YAMLSeq)) fail("官方快照的文档根必须是序列");
  if (root.items.length !== 1) fail(`官方快照的文档根必须恰好包含一条操作，实际 ${root.items.length} 条`);
  const operation = root.items[0];
  if (!(operation instanceof YAMLMap)) fail("官方快照根序列的条目必须是映射");
  for (const pair of operation.items) {
    if (pair.key?.value !== "insert") {
      fail(`官方快照只允许 insert 操作，发现 ${show(pair.key?.value)}（拒绝 remove 等并列操作）`);
    }
  }
  const inserts = operation.get("insert");
  if (!(inserts instanceof YAMLSeq)) fail("insert 必须是序列");
  if (inserts.items.length !== 1) fail(`insert 必须是恰好包含一条声明的序列，实际 ${inserts.items.length} 条`);
  const decl = inserts.items[0];
  if (!(decl instanceof YAMLMap)) fail("insert 条目必须是映射");
  rejectAliasKeys(decl, "insert[0]");
  const declaredId = decl.get("id");
  if (declaredId !== UPSTREAM.declarationId) fail(`声明 id 应为 ${UPSTREAM.declarationId}，实际为 ${show(declaredId)}`);
  const declaredName = decl.get("name");
  if (declaredName !== UPSTREAM.presetPackage) fail(`声明 name 应为 ${UPSTREAM.presetPackage}，实际为 ${show(declaredName)}`);
  const config = decl.get("config");
  if (!(config instanceof YAMLMap)) fail("声明缺少 config 映射");
  rejectAliasKeys(config, "insert[0].config");
  const configId = config.get("id");
  if (configId !== UPSTREAM.configId) fail(`config.id 应为 ${UPSTREAM.configId}，实际为 ${show(configId)}`);
  const plugins = config.get("plugins");
  if (plugins === undefined || plugins === null) fail("config 缺少 plugins 序列");
  if (!(plugins instanceof YAMLSeq) || plugins.items.length === 0) fail("config.plugins 必须是非空序列");
  return { decl, config, plugins };
}

// 在读取标量值之前校验节点类型，避免别名绕过包名匹配。
function readPluginIdentity(node, key, indexPath) {
  const field = node.get(key, true);
  if (
    !(field instanceof Scalar) || typeof field.value !== "string" || field.value.trim().length === 0
    || (field.tag !== undefined && field.tag !== "tag:yaml.org,2002:str")
  ) {
    fail(`${indexPath}.${key} 必须是非空字符串标量，禁止使用别名或动态标签`);
  }
  return field.value;
}

// 记录索引路径、完整插件路径和身份。分组标记须一致，插件 ID 须在整棵树内唯一。
function collectPluginRecords(plugins) {
  const records = [];
  const visit = (node, indexPath, path, depth) => {
    if (!(node instanceof YAMLMap)) fail(`${indexPath} 不是插件映射`);
    const id = readPluginIdentity(node, "id", indexPath);
    const name = readPluginIdentity(node, "name", indexPath);
    const groupFlag = node.get("group") === true;
    const namedGroup = name === "cordis:group";
    if (groupFlag !== namedGroup) {
      fail(`分组标记冲突：${indexPath}（${id}）的 group 为 ${groupFlag}、name 为 ${show(name)}，二者必须同时表示分组`);
    }
    const currentPath = `${path}/${id}`;
    const record = { node, id, name, depth, isGroup: groupFlag, indexPath, path: currentPath };
    records.push(record);
    if (!groupFlag) return;
    const children = node.get("config");
    if (!(children instanceof YAMLSeq)) fail(`分组 ${id} 的 config 必须是子插件序列`);
    children.items.forEach((child, index) =>
      visit(child, `${indexPath}/${id}[${index}]`, currentPath, depth + 1));
  };
  plugins.items.forEach((plugin, index) => visit(plugin, `plugins[${index}]`, "plugins", 0));
  const seen = new Map();
  for (const record of records) {
    if (seen.has(record.id)) {
      fail(`插件 ID 重复：${record.id}（${seen.get(record.id).indexPath} 与 ${record.indexPath}）`);
    }
    seen.set(record.id, record);
  }
  return records;
}

// 校验生成器要解释的插件和分组映射，分组之外的插件配置按原样保留。
function validatePresetPlugins(plugins) {
  const records = collectPluginRecords(plugins);
  for (const { node, indexPath } of records) rejectAliasKeys(node, indexPath);
  return records;
}

// 按 id 或包名列出候选节点：time-context 与财务插件都用该口径匹配。
function pluginCandidates(records, id, name) {
  return records.filter((record) => record.id === id || record.name === name);
}

// 输入侧：唯一 time-context 候选必须位于顶层并同时匹配 id 与包名。
function requireSingleTimeContext(records) {
  const candidates = pluginCandidates(records, MONEY_PAL.timeContextId, MONEY_PAL.timeContextPackage);
  if (candidates.length !== 1) {
    const listed = candidates.length > 0 ? `：${candidates.map((record) => record.indexPath).join("、")}` : "";
    fail(`必须恰好存在一个 time-context 插件，实际 ${candidates.length} 个${listed}`);
  }
  const found = candidates[0];
  if (found.depth !== 0) fail(`time-context 插件必须位于顶层，实际位于 ${found.indexPath}`);
  if (found.id !== MONEY_PAL.timeContextId || found.name !== MONEY_PAL.timeContextPackage) {
    fail(`time-context 身份不完整：${found.indexPath} 的 id 为 ${show(found.id)}、name 为 ${show(found.name)}，期望 id 为 ${MONEY_PAL.timeContextId}、name 为 ${MONEY_PAL.timeContextPackage}`);
  }
  return found;
}

// 输入侧：财务插件的候选（按 ID 或包名）必须为零，由生成器在末尾追加唯一一份。
function assertNoFinancePlugin(records) {
  const candidates = pluginCandidates(records, MONEY_PAL.financePluginId, MONEY_PAL.financePluginName);
  if (candidates.length > 0) {
    const listed = candidates.map((record) => `${record.indexPath}（id 为 ${show(record.id)}，name 为 ${show(record.name)}）`).join("、");
    fail(`上游快照不得已包含财务插件：${listed}`);
  }
}

function headerLines(source) {
  return [
    ` MoneyPal 预设声明，由 ${source.package}@${source.version} 的 standard 预设生成，请勿手工编辑。`,
    ` 来源：${source.tarballUrl}`,
    ` npm integrity：${source.integrity}`,
    ` 快照 SHA-256：${source.snapshotSha256}`,
    ` 再生成：npm run preset:sync`,
  ];
}

// 在快照文档上原位应用三项增量：声明身份、时间上下文、末尾财务插件。
// 先完成全部校验（声明身份、插件树结构、关键插件候选），再执行任何 set/追加。
export function applyMoneyPalDeltas(doc, source) {
  const { decl, config, plugins } = validateUpstreamDeclaration(doc);
  const records = validatePresetPlugins(plugins);
  const timePlugin = requireSingleTimeContext(records);
  assertNoFinancePlugin(records);

  // 增量一：preset-dsh-moneypal 身份（id 保留声明位置，name/description 插入其后，order 原位改值）。
  decl.set("id", MONEY_PAL.declarationId);
  config.set("id", MONEY_PAL.presetId);
  const idIndex = config.items.findIndex((pair) => pair.key?.value === "id");
  config.items.splice(
    idIndex + 1,
    0,
    new Pair(new Scalar("name"), new Scalar(MONEY_PAL.displayName)),
    new Pair(new Scalar("description"), new Scalar(MONEY_PAL.description)),
  );
  config.set("order", MONEY_PAL.order);

  // 增量二：唯一 time-context 原位设置 timeZone，保留官方 ID 与既有 config 键。
  let timeConfig = timePlugin.node.get("config");
  if (typeof timeConfig?.get !== "function") {
    timeConfig = new YAMLMap();
    timePlugin.node.set("config", timeConfig);
  }
  timeConfig.set("timeZone", MONEY_PAL.timeZone);

  // 增量三：末尾追加一次财务插件，不覆盖宿主 standard。
  const readonly = new YAMLMap();
  readonly.set("id", MONEY_PAL.financePluginId);
  const financeName = new Scalar(MONEY_PAL.financePluginName);
  financeName.type = Scalar.QUOTE_SINGLE;
  readonly.set("name", financeName);
  plugins.items.push(readonly);

  if (source) doc.commentBefore = headerLines(source).join("\n");
}

// 复核一：上游内容原样保留。逐插件对比快照与生成结果（time-context 允许多出 config）。
function verifyPreservedUpstream(snapshotDoc, generatedDoc) {
  const upstream = locateDeclaration(snapshotDoc, "preset-standard").plugins;
  const generated = locateDeclaration(generatedDoc, MONEY_PAL.declarationId).plugins;
  if (generated.items.length !== upstream.items.length + 1) {
    fail(`生成结果插件数应为 ${upstream.items.length + 1}，实际 ${generated.items.length}`);
  }
  for (let index = 0; index < upstream.items.length; index++) {
    const from = upstream.items[index];
    const to = generated.items[index];
    if (from.get("id") !== to.get("id")) fail(`插件顺序改变：${from.get("id")} → ${to.get("id")}`);
    if (from.get("id") === MONEY_PAL.timeContextId) {
      const config = to.get("config");
      if (typeof config?.get !== "function" || config.get("timeZone") !== MONEY_PAL.timeZone) {
        fail("time-context 缺少 Asia/Shanghai 时区配置");
      }
      to.delete("config");
    }
    if (nodeText(from) !== nodeText(to)) {
      fail(`上游插件 ${from.get("id")} 的内容被改动`);
    }
  }
  const appended = generated.items.at(-1);
  if (appended.get("id") !== MONEY_PAL.financePluginId || appended.get("name") !== MONEY_PAL.financePluginName) {
    fail("末尾必须是 dsh-moneypal-readonly（dsh-moneypal/dsh）");
  }
}

// 复核二：生成文本可重新解析且满足全部增量后约束（候选口径与输入侧一致，含递归）。
function verifyGeneratedText(text) {
  const doc = composeDocument(text);
  const { decl, config, plugins } = locateDeclaration(doc, MONEY_PAL.declarationId);
  rejectAliasKeys(decl, "insert[0]");
  rejectAliasKeys(config, "insert[0].config");
  const records = validatePresetPlugins(plugins);
  if (decl.get("name") !== MONEY_PAL.presetPackage) fail(`预设载体应为 ${MONEY_PAL.presetPackage}`);
  if (config.get("id") !== MONEY_PAL.presetId) fail(`预设 ID 应为 ${MONEY_PAL.presetId}`);
  if (config.get("name") !== MONEY_PAL.displayName) fail(`预设名称应为 ${MONEY_PAL.displayName}`);
  if (config.get("description") !== MONEY_PAL.description) fail("预设说明不一致");
  if (config.get("order") !== MONEY_PAL.order) fail(`预设排序值应为 ${MONEY_PAL.order}`);
  const contexts = pluginCandidates(records, MONEY_PAL.timeContextId, MONEY_PAL.timeContextPackage);
  if (
    contexts.length !== 1 || contexts[0].depth !== 0
    || contexts[0].id !== MONEY_PAL.timeContextId || contexts[0].name !== MONEY_PAL.timeContextPackage
    || contexts[0].node.get("config")?.get("timeZone") !== MONEY_PAL.timeZone
  ) {
    fail(`time-context 必须恰好出现一次且时区为 ${MONEY_PAL.timeZone}`);
  }
  const finance = pluginCandidates(records, MONEY_PAL.financePluginId, MONEY_PAL.financePluginName);
  if (
    finance.length !== 1 || finance[0].depth !== 0
    || finance[0].id !== MONEY_PAL.financePluginId || finance[0].name !== MONEY_PAL.financePluginName
    || plugins.items.at(-1) !== finance[0].node
  ) {
    fail(`${MONEY_PAL.financePluginName} 必须恰好出现一次且位于顶层列表末尾`);
  }
  const text2 = doc.toString({ lineWidth: 0 });
  if (text2 !== text) fail("生成文本不是序列化不动点，输出不可复现");
}

// 快照文本 + 来源信息 → 完整 MoneyPal 预设文本。相同输入总是逐字节一致。
export function generateMoneyPalPreset(snapshotText, source) {
  const snapshotDoc = composeDocument(snapshotText);
  const doc = composeDocument(snapshotText);
  applyMoneyPalDeltas(doc, source);
  const text = doc.toString({ lineWidth: 0 });
  verifyPreservedUpstream(snapshotDoc, composeDocument(text));
  verifyGeneratedText(text);
  return text;
}

// 工具函数：把声明里的插件树展平为 path → 序列化文本，用于同步报告。
// 复用与生成器相同的递归遍历；分组只序列化自身属性（name/group/isolate 等），子成员各自成条目。
export function flattenPlugins(text) {
  const doc = composeDocument(text);
  const plugins = locateDeclaration(doc).plugins;
  const flat = new Map();
  for (const record of collectPluginRecords(plugins)) {
    if (flat.has(record.path)) fail(`插件路径重复：${record.path}（${record.indexPath}）`);
    if (!record.isGroup) {
      flat.set(record.path, nodeText(record.node));
      continue;
    }
    const shallow = new YAMLMap();
    for (const pair of record.node.items) {
      if (pair.key?.value !== "config") shallow.items.push(pair);
    }
    flat.set(record.path, nodeText(shallow));
  }
  return flat;
}

// 对比两份声明，返回人类可读的插件级差异（顺序保持，不输出无差异项）。
export function diffDeclarationPlugins(oldText, newText) {
  const changes = [];
  const before = flattenPlugins(oldText);
  const after = flattenPlugins(newText);
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  for (const key of keys) {
    const was = before.get(key);
    const now = after.get(key);
    if (was === undefined) changes.push(`新增 ${key}`);
    else if (now === undefined) changes.push(`移除 ${key}`);
    else if (was !== now) changes.push(`修改 ${key}`);
  }
  return changes;
}
