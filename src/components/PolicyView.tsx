import { useEffect, useMemo, useState } from "react";
import { Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { api } from "../lib/tauri";
import type {
  AgentId,
  ContextLayer,
  MemoryCategory,
  MutabilityMode,
  PolicyConfig,
  VisibilityScope,
} from "../types/openviking";

interface PolicyViewProps {
  policy: PolicyConfig;
  onSave: (next: PolicyConfig) => Promise<void>;
}

const AGENT_LABELS: Record<AgentId, string> = {
  "claude-code": "Claude Code",
  codex: "Codex (Desktop + CLI)",
  pi: "pi Coding Agent",
  antigravity: "Antigravity (反重力)",
  "deepseek-harness": "DeepSeek Harness (dsh)",
};

const CATEGORIES: Array<{ id: MemoryCategory; label: string }> = [
  { id: "profile", label: "Profile（用户画像）" },
  { id: "preferences", label: "Preferences（偏好习惯）" },
  { id: "entities", label: "Entities（项目/实体）" },
  { id: "events", label: "Events（历史事件）" },
  { id: "cases", label: "Cases（踩坑案例）" },
  { id: "patterns", label: "Patterns（复用模式）" },
];

export function PolicyView({ policy, onSave }: PolicyViewProps) {
  const [draft, setDraft] = useState<PolicyConfig>(policy);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [newMapPath, setNewMapPath] = useState("");
  const [newMapUri, setNewMapUri] = useState("viking://resources/projects/");
  const [newMapVis, setNewMapVis] = useState<VisibilityScope>("shared");
  const [newGlob, setNewGlob] = useState("");

  useEffect(() => {
    setDraft(policy);
  }, [policy]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(policy),
    [draft, policy],
  );

  const handleSave = async () => {
    const score = draft.budget.min_recall_score ?? 0.6;
    if (!Number.isFinite(score) || score < 0 || score > 1) {
      setMsg("保存失败：最低召回相似度门控必须在 0.0 到 1.0 之间。");
      return;
    }
    const penalty = draft.budget.cross_project_penalty ?? 0.25;
    if (!Number.isFinite(penalty) || penalty < 0 || penalty > 1) {
      setMsg("保存失败：跨项目降权幅度必须在 0.0 到 1.0 之间。");
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      await onSave(draft);
      setMsg("策略已原子写入 ~/.openviking/policy.toml，ov-bridge 将在下次调用时自动热加载。");
    } catch (e) {
      setMsg(`保存失败：${String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const addMapping = () => {
    if (!newMapPath.trim() || !newMapUri.startsWith("viking://")) return;
    setDraft({
      ...draft,
      routing: {
        ...draft.routing,
        workspace_mappings: [
          ...draft.routing.workspace_mappings,
          {
            local_path: newMapPath.trim(),
            resource_uri: newMapUri.trim(),
            visibility: newMapVis,
          },
        ],
      },
    });
    setNewMapPath("");
  };

  const addGlob = () => {
    if (!newGlob.trim()) return;
    setDraft({
      ...draft,
      routing: {
        ...draft.routing,
        protected_rule_globs: [...draft.routing.protected_rule_globs, newGlob.trim()],
      },
    });
    setNewGlob("");
  };

  return (
    <div className="h-full overflow-y-auto p-6 pb-20 space-y-6 relative">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-zinc-100">内置记忆治理策略中心</h1>
          <p className="text-xs text-zinc-400 mt-1">
            配置项目路由与记忆预算（落盘于{" "}
            <code className="font-mono text-zinc-300">~/.openviking/policy.toml</code>）。
          </p>
        </div>
        <button
          onClick={handleSave}
          disabled={saving || !isDirty}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-medium text-white transition-opacity"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? "保存中..." : isDirty ? "保存更改" : "已同步"}
        </button>
      </div>

      {msg && (
        <div className="px-3.5 py-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/25 text-xs text-indigo-200">
          {msg}
        </div>
      )}

      <section className="rounded-xl bg-surface-1 border border-border-subtle p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <label className="text-sm font-semibold text-zinc-100 block">
              会话归档阈值（Token，0 表示每轮立即归档）
            </label>
            <p className="text-xs text-zinc-400 mt-0.5">
              达到该阈值或触发 PreCompact / SessionEnd 时自动提交远端抽取记忆。
            </p>
          </div>
          <input
            type="number"
            min={0}
            step={100}
            value={draft.global.capture_commit_tokens ?? 0}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                global: {
                  ...prev.global,
                  capture_commit_tokens: Math.max(0, Math.floor(Number(e.target.value))),
                },
              }))
            }
            className="w-28 shrink-0 rounded-lg bg-surface-2 border border-border-subtle px-3 py-2 font-mono text-xs text-zinc-200"
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <label className="text-sm font-semibold text-zinc-100 block">
              本机标识别名（可选，如 win-office）
            </label>
            <p className="text-xs text-zinc-400 mt-0.5">
              用于区分多台电脑的本机实体记忆，避免跨机召回无效本地路径。
            </p>
          </div>
          <input
            value={draft.global.machine_label ?? ""}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                global: {
                  ...prev.global,
                  machine_label: e.target.value,
                },
              }))
            }
            placeholder="自动按 OS 识别"
            className="w-36 shrink-0 rounded-lg bg-surface-2 border border-border-subtle px-3 py-2 font-mono text-xs text-zinc-200"
          />
        </div>
      </section>
      {/* 1. Scope Router */}
      <section className="rounded-xl bg-surface-1 border border-border-subtle p-5 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-100">1. 作用域路由与规则保护（Scope Router）</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <label className="flex items-center justify-between p-3 rounded-lg bg-surface-2 border border-border-subtle">
            <span>自动识别 Git Remote 映射到项目目录</span>
            <input
              type="checkbox"
              checked={draft.routing.auto_map_git_repo}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  routing: { ...draft.routing, auto_map_git_repo: e.target.checked },
                })
              }
            />
          </label>
          <label className="flex items-center justify-between p-3 rounded-lg bg-surface-2 border border-border-subtle">
            <span>隔离各 Agent 私有空间（viking://agent/&#123;id&#125;/memories/）</span>
            <input
              type="checkbox"
              checked={draft.routing.isolate_agent_namespaces}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  routing: { ...draft.routing, isolate_agent_namespaces: e.target.checked },
                })
              }
            />
          </label>
          <label className="flex items-center justify-between p-3 rounded-lg bg-surface-2 border border-border-subtle">
            <span>优先读取项目根目录 RESOURCE_POLICY.md</span>
            <input
              type="checkbox"
              checked={draft.routing.respect_project_policy_file}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  routing: { ...draft.routing, respect_project_policy_file: e.target.checked },
                })
              }
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-zinc-400">Inbox 兜底目录 URI</label>
          <input
            value={draft.routing.inbox_uri}
            onChange={(e) =>
              setDraft({ ...draft, routing: { ...draft.routing, inbox_uri: e.target.value } })
            }
            className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-xs text-zinc-200"
          />
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-zinc-300">手动目录映射（优先于 Git 自动识别）</div>
          <div className="space-y-1.5">
            {draft.routing.workspace_mappings.map((m, idx) => (
              <div
                key={`${m.local_path}-${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-surface-2 border border-border-subtle font-mono text-[11px]"
              >
                <span className="text-zinc-200 truncate">{m.local_path}</span>
                <span className="text-zinc-500">→</span>
                <span className="text-indigo-300 truncate flex-1">{m.resource_uri}</span>
                <span className="px-1.5 py-0.5 rounded bg-surface-1 text-[10px] text-zinc-400">
                  {m.visibility}
                </span>
                <button
                  onClick={() =>
                    setDraft({
                      ...draft,
                      routing: {
                        ...draft.routing,
                        workspace_mappings: draft.routing.workspace_mappings.filter(
                          (_, i) => i !== idx,
                        ),
                      },
                    })
                  }
                  className="text-zinc-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              value={newMapPath}
              onChange={(e) => setNewMapPath(e.target.value)}
              placeholder="~/work/my-repo"
              className="flex-1 min-w-[160px] bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-xs text-zinc-200"
            />
            <input
              value={newMapUri}
              onChange={(e) => setNewMapUri(e.target.value)}
              placeholder="viking://resources/projects/my-repo/"
              className="flex-1 min-w-[220px] bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-xs text-zinc-200"
            />
            <select
              value={newMapVis}
              onChange={(e) => setNewMapVis(e.target.value as VisibilityScope)}
              className="bg-surface-2 border border-border-subtle rounded-lg px-2 py-1.5 text-xs text-zinc-200"
            >
              <option value="shared">shared</option>
              <option value="private">private</option>
            </select>
            <button
              onClick={addMapping}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-border-subtle text-xs text-zinc-200"
            >
              <Plus className="w-3.5 h-3.5" />
              添加
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-zinc-300">人工强约束规则只读保护（protected_rule_globs）</div>
          <div className="flex flex-wrap gap-1.5">
            {draft.routing.protected_rule_globs.map((g, idx) => (
              <span
                key={`${g}-${idx}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-2 border border-border-subtle font-mono text-[11px] text-zinc-300"
              >
                {g}
                <button
                  onClick={() =>
                    setDraft({
                      ...draft,
                      routing: {
                        ...draft.routing,
                        protected_rule_globs: draft.routing.protected_rule_globs.filter(
                          (_, i) => i !== idx,
                        ),
                      },
                    })
                  }
                  className="text-zinc-500 hover:text-rose-400"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={newGlob}
              onChange={(e) => setNewGlob(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addGlob()}
              placeholder="新增保护 Glob，如 **/SECURITY.md"
              className="flex-1 bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-xs text-zinc-200"
            />
            <button
              onClick={addGlob}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-border-subtle text-xs text-zinc-200"
            >
              <Plus className="w-3.5 h-3.5" />
              添加
            </button>
          </div>
        </div>
      </section>

      {/* 2. Tiered Token Budget + Six-Category Quotas & Mutability */}
      <section className="rounded-xl bg-surface-1 border border-border-subtle p-5 space-y-5">
        <h2 className="text-sm font-semibold text-zinc-100">2. 分层注入与按 Agent Token 预算</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-3 rounded-lg bg-surface-2 border border-border-subtle flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-zinc-200">最低召回相似度门控（宁缺毋滥）</div>
              <div className="text-[11px] text-zinc-400">低于此分数的松散匹配直接跳过，避免上下文噪音</div>
            </div>
            <input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={draft.budget.min_recall_score ?? 0.6}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const clamped = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
                setDraft({
                  ...draft,
                  budget: { ...draft.budget, min_recall_score: clamped },
                });
              }}
              className="w-20 bg-surface-1 border border-border-subtle rounded px-2 py-1 font-mono text-zinc-200"
            />
          </div>
          <div className="p-3 rounded-lg bg-surface-2 border border-border-subtle flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-zinc-200">单次召回最大条数上限</div>
              <div className="text-[11px] text-zinc-400">行动型 Agent 建议 1–3 条精准规程，避免多例干扰</div>
            </div>
            <input
              type="number"
              min={1}
              max={10}
              step={1}
              value={draft.budget.max_recall_items ?? 3}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const next = Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 1;
                setDraft({
                  ...draft,
                  budget: { ...draft.budget, max_recall_items: next },
                });
              }}
              className="w-20 bg-surface-1 border border-border-subtle rounded px-2 py-1 font-mono text-zinc-200"
            />
          </div>
          <label className="p-3 rounded-lg bg-surface-2 border border-border-subtle flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-zinc-200">启用项目 / 机器 / 环境三层召回隔离</div>
              <div className="text-[11px] text-zinc-400">拦截异机本地记忆，跨项目与跨环境按降权保留处理</div>
            </div>
            <input
              type="checkbox"
              checked={draft.budget.scope_isolation_enabled ?? true}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  budget: { ...draft.budget, scope_isolation_enabled: e.target.checked },
                })
              }
            />
          </label>
          <div className="p-3 rounded-lg bg-surface-2 border border-border-subtle flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-zinc-200">跨项目召回降权幅度（0.0–1.0）</div>
              <div className="text-[11px] text-zinc-400">其他项目记忆扣除该分值后参与排序，低于门控则跳过</div>
            </div>
            <input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={draft.budget.cross_project_penalty ?? 0.25}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const clamped = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
                setDraft({
                  ...draft,
                  budget: { ...draft.budget, cross_project_penalty: clamped },
                });
              }}
              className="w-20 bg-surface-1 border border-border-subtle rounded px-2 py-1 font-mono text-zinc-200"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(Object.keys(AGENT_LABELS) as AgentId[]).map((agentId) => {
            const ov = draft.budget.agent_overrides[agentId] ?? {};
            const tokens = ov.max_recall_tokens ?? draft.budget.max_recall_tokens;
            const layer = ov.default_recall_layer ?? draft.budget.default_recall_layer;
            return (
              <div
                key={agentId}
                className="p-3.5 rounded-lg bg-surface-2 border border-border-subtle space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">
                    {AGENT_LABELS[agentId]}
                  </span>
                  <span className="font-mono text-xs text-indigo-300">{tokens} tokens</span>
                </div>
                <input
                  type="range"
                  min={500}
                  max={6000}
                  step={100}
                  value={tokens}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      budget: {
                        ...draft.budget,
                        agent_overrides: {
                          ...draft.budget.agent_overrides,
                          [agentId]: { ...ov, max_recall_tokens: Number(e.target.value) },
                        },
                      },
                    })
                  }
                  className="w-full accent-indigo-500"
                />
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>默认召回层级</span>
                  <select
                    value={layer}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        budget: {
                          ...draft.budget,
                          agent_overrides: {
                            ...draft.budget.agent_overrides,
                            [agentId]: {
                              ...ov,
                              default_recall_layer: e.target.value as ContextLayer,
                            },
                          },
                        },
                      })
                    }
                    className="bg-surface-1 border border-border-subtle rounded px-2 py-0.5 font-mono text-zinc-200"
                  >
                    <option value="l0">L0 (~100t 摘要)</option>
                    <option value="l1">L1 (~2k 概览)</option>
                    <option value="l2">L2 (全文)</option>
                  </select>
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-zinc-300">六类记忆独立配额与更新策略</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
            {CATEGORIES.map((cat) => (
              <div
                key={cat.id}
                className="p-3 rounded-lg bg-surface-2 border border-border-subtle space-y-2"
              >
                <div className="text-[11px] font-medium text-zinc-200">{cat.label}</div>
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="number"
                    min={50}
                    step={50}
                    value={draft.budget.category_quotas[cat.id] ?? 200}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        budget: {
                          ...draft.budget,
                          category_quotas: {
                            ...draft.budget.category_quotas,
                            [cat.id]: Number(e.target.value),
                          },
                        },
                      })
                    }
                    className="w-24 bg-surface-1 border border-border-subtle rounded px-2 py-1 font-mono text-[11px] text-zinc-200"
                  />
                  <select
                    value={draft.lifecycle.category_mutability[cat.id] ?? "immutable"}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        lifecycle: {
                          ...draft.lifecycle,
                          category_mutability: {
                            ...draft.lifecycle.category_mutability,
                            [cat.id]: e.target.value as MutabilityMode,
                          },
                        },
                      })
                    }
                    className="bg-surface-1 border border-border-subtle rounded px-2 py-1 font-mono text-[11px] text-zinc-200"
                  >
                    <option value="mutable">mutable（可合并）</option>
                    <option value="immutable">immutable（仅归档）</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-xl bg-surface-1 border border-border-subtle p-5 space-y-3 text-xs text-zinc-400">
        <h2 className="text-sm font-semibold text-zinc-100">升级说明与本地数据</h2>
        <p>旧的定时整理、会话数触发、冷热归档和自动应用已停用。历史建议和快照仍可查看。提交成功后不再额外保存对话正文。</p>
        <button className="text-amber-300" onClick={async () => {
          if (!window.confirm("永久清理当前连接的旧对话校验副本？不会影响待发送消息和服务器记忆。")) return;
          try {
            const count = await api.clearLegacyTranscripts();
            setMsg(`已清理 ${count} 条旧对话副本。`);
          } catch (e) { setMsg(String(e)); }
        }}>清理旧版对话校验副本</button>
      </section>

      {/* Sticky Dirty-State Unsaved Changes Bar */}
      {isDirty && (
        <div className="sticky bottom-3 z-20 mx-auto max-w-2xl rounded-xl bg-surface-2/95 backdrop-blur border border-indigo-500/40 shadow-2xl px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
          <span className="text-indigo-200 font-medium">
            检测到未保存的策略修改，保存后将热同步至所有本地 Agent。
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                setDraft(policy);
                setMsg(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-1 hover:bg-surface-3 border border-border-subtle text-zinc-300"
            >
              <RotateCcw className="w-3 h-3" />
              放弃更改
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
            >
              <Save className="w-3 h-3" />
              {saving ? "保存中..." : "保存生效"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
