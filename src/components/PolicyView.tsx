import { useEffect, useMemo, useState } from "react";
import { Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import type {
  AgentId,
  ContextLayer,
  DreamingTrigger,
  MemoryCategory,
  MutabilityMode,
  PolicyConfig,
  ReflectorMode,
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
            配置作用域路由、分层 Token 预算、六类记忆配额/可变性以及 Dreaming 后台异步整理规则（落盘于{" "}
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

      {/* 3. Dreaming & Archival */}
      <section className="rounded-xl bg-surface-1 border border-border-subtle p-5 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-100">3. Dreaming 后台整理与冷记忆归档</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
          <div className="space-y-1.5">
            <label className="text-zinc-400">触发模式</label>
            <select
              value={draft.lifecycle.dreaming.trigger}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      trigger: e.target.value as DreamingTrigger,
                    },
                  },
                })
              }
              className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 text-zinc-200"
            >
              <option value="schedule">Cron 定时</option>
              <option value="session_threshold">累计会话数阈值</option>
              <option value="manual">仅手动触发</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-zinc-400">定时 Cron / 会话阈值</label>
            {draft.lifecycle.dreaming.trigger === "session_threshold" ? (
              <input
                type="number"
                min={1}
                value={draft.lifecycle.dreaming.session_threshold}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    lifecycle: {
                      ...draft.lifecycle,
                      dreaming: {
                        ...draft.lifecycle.dreaming,
                        session_threshold: Number(e.target.value),
                      },
                    },
                  })
                }
                className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
              />
            ) : (
              <input
                value={draft.lifecycle.dreaming.cron}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    lifecycle: {
                      ...draft.lifecycle,
                      dreaming: { ...draft.lifecycle.dreaming, cron: e.target.value },
                    },
                  })
                }
                className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
              />
            )}
          </div>
          <div className="space-y-1.5">
            <label className="text-zinc-400">冷记忆归档天数</label>
            <input
              type="number"
              min={7}
              value={draft.lifecycle.archival.stale_days}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    archival: {
                      ...draft.lifecycle.archival,
                      stale_days: Number(e.target.value),
                    },
                  },
                })
              }
              className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-zinc-400">归档目标 URI</label>
            <input
              value={draft.lifecycle.archival.archive_uri}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    archival: {
                      ...draft.lifecycle.archival,
                      archive_uri: e.target.value,
                    },
                  },
                })
              }
              className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-zinc-300">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.auto_snapshot_before_run}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      auto_snapshot_before_run: e.target.checked,
                    },
                  },
                })
              }
            />
            Commit 前自动创建 OpenViking Snapshot（支持一键回滚）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.require_human_review}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      require_human_review: e.target.checked,
                    },
                  },
                })
              }
            />
            启用人工审核台（Stage-then-Commit）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.auto_apply_low_risk ?? false}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      auto_apply_low_risk: e.target.checked,
                    },
                  },
                })
              }
            />
            低风险变更自动执行并创建快照（中高风险与冲突仍留待人工审核）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.compile_wiki}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: { ...draft.lifecycle.dreaming, compile_wiki: e.target.checked },
                  },
                })
              }
            />
            定期触发 Wiki 编译（POST /api/v1/compile）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.demote_cold_index ?? true}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: { ...draft.lifecycle.dreaming, demote_cold_index: e.target.checked },
                  },
                })
              }
            />
            自动降级冷/超长顶层索引（DemoteFromIndex）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.incremental_mode ?? true}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: { ...draft.lifecycle.dreaming, incremental_mode: e.target.checked },
                  },
                })
              }
            />
            增量 Dreaming 扫描（仅比对近期变动或命中笔记）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.verify_against_transcripts ?? true}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      verify_against_transcripts: e.target.checked,
                    },
                  },
                })
              }
            />
            对照本地已提交对话日志做事实验证（Ground-Truth 纠错）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.dreaming.reclassify_misplaced ?? true}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      reclassify_misplaced: e.target.checked,
                    },
                  },
                })
              }
            />
            偏好/画像混入本机路径时自动提案迁移至 entities（分类纠偏）
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.lifecycle.archival.respect_ttl_expiry ?? true}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    archival: { ...draft.lifecycle.archival, respect_ttl_expiry: e.target.checked },
                  },
                })
              }
            />
            启用事件 TTL 到期立即拦截与归档（expires_at）
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1.5">
            <label className="text-zinc-400">索引降级未命中天数</label>
            <input
              type="number"
              min={3}
              value={draft.lifecycle.dreaming.demote_stale_days ?? 21}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      demote_stale_days: Math.max(1, Number(e.target.value)),
                    },
                  },
                })
              }
              className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-zinc-400">顶层单条索引字节上限</label>
            <input
              type="number"
              min={256}
              step={256}
              value={draft.lifecycle.dreaming.max_index_entry_bytes ?? 2048}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    dreaming: {
                      ...draft.lifecycle.dreaming,
                      max_index_entry_bytes: Math.max(0, Number(e.target.value)),
                    },
                  },
                })
              }
              className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-zinc-400">Events 默认 TTL 天数（0=不强制，推荐 14）</label>
            <input
              type="number"
              min={0}
              value={draft.lifecycle.archival.episode_default_ttl_days ?? 14}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    archival: {
                      ...draft.lifecycle.archival,
                      episode_default_ttl_days: Math.max(0, Number(e.target.value)),
                    },
                  },
                })
              }
              className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-zinc-400">单篇 Event 归档体积上限（字节，0=不限制）</label>
            <input
              type="number"
              min={0}
              step={1024}
              value={draft.lifecycle.archival.max_event_bytes ?? 8192}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  lifecycle: {
                    ...draft.lifecycle,
                    archival: {
                      ...draft.lifecycle.archival,
                      max_event_bytes: Math.max(0, Math.floor(Number(e.target.value))),
                    },
                  },
                })
              }
              className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-border-subtle space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-200">
              Dreaming 语义反思器（睡眠期提纯引擎）
            </span>
            <span className="text-[11px] text-zinc-500">
              建议优先复用本机强模型 CLI（claude / codex）提纯规程记忆；小参数端侧模型建议保持关闭低风险自动执行
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="space-y-1.5">
              <label className="text-zinc-400">反思器模式</label>
              <select
                value={draft.lifecycle.dreaming.reflector_mode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    lifecycle: {
                      ...draft.lifecycle,
                      dreaming: {
                        ...draft.lifecycle.dreaming,
                        reflector_mode: e.target.value as ReflectorMode,
                      },
                    },
                  })
                }
                className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 text-zinc-200"
              >
                <option value="deterministic">纯程序确定性模式（零 Token）</option>
                <option value="local_cli">复用本机 CLI Agent（claude / codex）</option>
                <option value="openai_compatible">自定义 LLM 端点（Ollama / OpenAI）</option>
              </select>
            </div>

            {draft.lifecycle.dreaming.reflector_mode === "local_cli" && (
              <div className="space-y-1.5">
                <label className="text-zinc-400">首选本机 CLI</label>
                <select
                  value={draft.lifecycle.dreaming.reflector_cli_agent}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      lifecycle: {
                        ...draft.lifecycle,
                        dreaming: {
                          ...draft.lifecycle.dreaming,
                          reflector_cli_agent: e.target.value,
                        },
                      },
                    })
                  }
                  className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 text-zinc-200"
                >
                  <option value="auto">自动探测（claude 优先，其次 codex）</option>
                  <option value="claude-code">Claude Code (claude -p)</option>
                  <option value="codex">Codex (codex exec)</option>
                </select>
              </div>
            )}

            {draft.lifecycle.dreaming.reflector_mode === "openai_compatible" && (
              <>
                <div className="space-y-1.5">
                  <label className="text-zinc-400">OpenAI 兼容 Base URL</label>
                  <input
                    value={draft.lifecycle.dreaming.reflector_endpoint}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        lifecycle: {
                          ...draft.lifecycle,
                          dreaming: {
                            ...draft.lifecycle.dreaming,
                            reflector_endpoint: e.target.value,
                          },
                        },
                      })
                    }
                    placeholder="http://127.0.0.1:11434/v1"
                    className="w-full bg-surface-2 border border-border-subtle rounded-lg px-3 py-2 font-mono text-zinc-200"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-zinc-400">模型名称 / API Key（可选）</label>
                  <div className="flex gap-2">
                    <input
                      value={draft.lifecycle.dreaming.reflector_model}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          lifecycle: {
                            ...draft.lifecycle,
                            dreaming: {
                              ...draft.lifecycle.dreaming,
                              reflector_model: e.target.value,
                            },
                          },
                        })
                      }
                      placeholder="qwen2.5:7b"
                      className="flex-1 bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-2 font-mono text-zinc-200"
                    />
                    <input
                      type="password"
                      value={draft.lifecycle.dreaming.reflector_api_key}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          lifecycle: {
                            ...draft.lifecycle,
                            dreaming: {
                              ...draft.lifecycle.dreaming,
                              reflector_api_key: e.target.value,
                            },
                          },
                        })
                      }
                      placeholder="API Key"
                      className="w-28 bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-2 font-mono text-zinc-200"
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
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
