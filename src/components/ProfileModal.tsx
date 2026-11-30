import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Copy, ExternalLink, Plus, RefreshCw, Terminal, Trash2, Wifi, X, XCircle } from "lucide-react";
import { api } from "../lib/tauri";
import type { OvProfile, ProfileStore, ServerStatus } from "../types/openviking";

interface ProfileModalProps {
  open: boolean;
  store: ProfileStore | null;
  onClose: () => void;
  onSaveStore: (next: ProfileStore) => Promise<void>;
}

export function ProfileModal({ open, store, onClose, onSaveStore }: ProfileModalProps) {
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("http://127.0.0.1:1933");
  const [apiKey, setApiKey] = useState("");
  const [account, setAccount] = useState("");
  const [user, setUser] = useState("");
  const [testResult, setTestResult] = useState<ServerStatus | null>(null);
  const [testedUrl, setTestedUrl] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<"uv" | "docker" | null>(null);

  const localHost = (() => {
    const raw = (testedUrl ?? url).trim();
    try {
      const parsed = new URL(raw);
      return parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    } catch {
      const m = raw.match(/(127\.0\.0\.1|localhost|\[?::1\]?)/i);
      return m ? m[1].replace(/^\[|\]$/g, "").toLowerCase() : "";
    }
  })();
  const isLocalTarget = ["127.0.0.1", "localhost", "::1"].includes(localHost);
  const isIpv6Local = localHost === "::1";

  const uvCmd = "uv tool install --python 3.13 openviking\nopenviking-server init\nopenviking-server";
  const dockerCmd =
    'docker run -d --name openviking -p 127.0.0.1:1933:1933 -v "$HOME/.openviking:/app/.openviking" ghcr.io/volcengine/openviking:latest\ndocker exec -it openviking openviking-server init';

  const copyCommand = async (kind: "uv" | "docker", cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(kind);
      window.setTimeout(() => setCopiedCmd((prev) => (prev === kind ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure in restricted contexts
    }
  };
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      openerRef.current?.focus();
    };
  }, [open]);

  if (!open || !store) return null;

  const handleTest = async () => {
    const target = url.trim();
    setTesting(true);
    setTestResult(null);
    setTestedUrl(target);
    try {
      const res = await api.testConnection(
        target,
        apiKey,
        account || undefined,
        user || undefined,
      );
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleAddOrUpdate = async () => {
    const key = name.trim() || `profile-${Date.now()}`;
    const nextProfile: OvProfile = {
      name: key,
      label: label.trim() || key,
      url: url.trim().replace(/\/+$/, ""),
      api_key: apiKey.trim(),
      account: account.trim() || null,
      user: user.trim() || null,
    };
    const next: ProfileStore = {
      active: key,
      profiles: { ...store.profiles, [key]: nextProfile },
    };
    await onSaveStore(next);
    setName("");
    setLabel("");
    setApiKey("");
    setTestResult(null);
    setTestedUrl(null);
  };

  const handleDelete = async (key: string) => {
    const keys = Object.keys(store.profiles).filter((k) => k !== key);
    if (keys.length === 0) return;
    const profiles = { ...store.profiles };
    delete profiles[key];
    const active = store.active === key ? keys[0] : store.active;
    await onSaveStore({ active, profiles });
  };

  const loadIntoForm = (p: OvProfile) => {
    setName(p.name);
    setLabel(p.label);
    setUrl(p.url);
    setApiKey(p.api_key);
    setAccount(p.account ?? "");
    setUser(p.user ?? "");
    setTestResult(null);
    setTestedUrl(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[calc(100vh-2rem)] bg-surface-1 border border-border-strong rounded-xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">远端 OpenViking 实例管理</h2>
            <p className="text-[11px] text-zinc-400">
              切换或保存后会自动同步至 <code className="font-mono">~/.openviking/ovcli.conf</code>（请使用 User Key）。
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-zinc-400 hover:text-zinc-200">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-5 gap-5 overflow-y-auto min-h-0 flex-1">
          {/* Existing Profiles */}
          <div className="md:col-span-2 space-y-2">
            <div className="text-[11px] font-semibold text-zinc-400 uppercase">已保存实例</div>
            <div className="space-y-1.5 max-h-72 overflow-y-auto">
              {Object.values(store.profiles).map((p) => (
                <div
                  key={p.name}
                  className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                    store.active === p.name
                      ? "bg-indigo-500/10 border-indigo-500/35"
                      : "bg-surface-2 border-border-subtle"
                  }`}
                >
                  <button
                    onClick={() => loadIntoForm(p)}
                    className="text-left min-w-0 flex-1"
                  >
                    <div className="font-medium text-zinc-100 truncate">{p.label}</div>
                    <div className="font-mono text-[10px] text-zinc-500 truncate">{p.url}</div>
                  </button>
                  {Object.keys(store.profiles).length > 1 && (
                    <button
                      onClick={() => void handleDelete(p.name)}
                      className="p-1 text-zinc-500 hover:text-rose-400"
                      title="删除实例"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Add / Edit Form */}
          <div className="md:col-span-3 space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-zinc-400">Profile ID</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="如 prod-vps"
                  className="w-full bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-zinc-200"
                />
              </div>
              <div className="space-y-1">
                <label className="text-zinc-400">显示名称</label>
                <input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="如 自建 VPS 远端"
                  className="w-full bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 text-zinc-200"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-zinc-400">Server URL</label>
              <input
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setTestResult(null);
                  setTestedUrl(null);
                }}
                placeholder="http://127.0.0.1:1933"
                className="w-full bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-zinc-200"
              />
            </div>

            <div className="space-y-1">
              <label className="text-zinc-400">User API Key（X-API-Key / Bearer）</label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="输入 User Key（勿用 Root Key）"
                className="w-full bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-zinc-200"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-zinc-400">Account（可选）</label>
                <input
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  placeholder="trusted 模式可选"
                  className="w-full bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-zinc-200"
                />
              </div>
              <div className="space-y-1">
                <label className="text-zinc-400">User（可选）</label>
                <input
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder="trusted 模式可选"
                  className="w-full bg-surface-2 border border-border-subtle rounded-lg px-2.5 py-1.5 font-mono text-zinc-200"
                />
              </div>
            </div>

            {testResult && (
              <div
                className={`p-2.5 rounded-lg border flex items-center gap-2 text-[11px] ${
                  testResult.reachable
                    ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                    : "bg-rose-500/10 border-rose-500/25 text-rose-300"
                }`}
              >
                {testResult.reachable ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {testResult.reachable
                    ? `连通正常（延迟 ${testResult.latency_ms} ms）`
                    : `连接失败：${testResult.error ?? "服务不可达"}`}
                </span>
              </div>
            )}

            {testResult && !testResult.reachable && testedUrl === url.trim() && isLocalTarget && (
              <div className="p-3 rounded-lg bg-surface-2 border border-amber-500/25 space-y-2.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium text-amber-200">
                    <Terminal className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>未检测到本地 OpenViking 服务（端口 1933）</span>
                  </div>
                  <a
                    href="https://docs.openviking.ai/en/getting-started/02-quickstart"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-300 hover:underline shrink-0"
                  >
                    官方指南
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <p className="text-zinc-400">
                  任选以下一种方式在终端依次执行（兼容 PowerShell / Bash），完成后点击重新检测：
                </p>
                {isIpv6Local && (
                  <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-200">
                    <span>上述命令默认监听 IPv4 127.0.0.1:1933，启动后请改用 http://127.0.0.1:1933 检测。</span>
                    <button
                      type="button"
                      onClick={() => {
                        setUrl("http://127.0.0.1:1933");
                        setTestResult(null);
                        setTestedUrl(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 shrink-0"
                    >
                      改用 127.0.0.1
                    </button>
                  </div>
                )}
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2 bg-surface-1 border border-border-subtle rounded px-2 py-1.5">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-[10px] text-zinc-500">uv（Python 3.13）</div>
                      <pre className="font-mono text-[10px] text-zinc-200 whitespace-pre-wrap break-all m-0">{uvCmd}</pre>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyCommand("uv", uvCmd)}
                      className="p-1 text-zinc-400 hover:text-zinc-100 shrink-0"
                      title="复制 uv 启动命令"
                    >
                      {copiedCmd === "uv" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <div className="flex items-start justify-between gap-2 bg-surface-1 border border-border-subtle rounded px-2 py-1.5">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-[10px] text-zinc-500">Docker（首次需执行 init 初始化配置）</div>
                      <pre className="font-mono text-[10px] text-zinc-200 whitespace-pre-wrap break-all m-0">{dockerCmd}</pre>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyCommand("docker", dockerCmd)}
                      className="p-1 text-zinc-400 hover:text-zinc-100 shrink-0"
                      title="复制 Docker 启动命令"
                    >
                      {copiedCmd === "docker" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={testing}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-200 hover:text-amber-100"
                  >
                    <RefreshCw className={`w-3 h-3 ${testing ? "animate-spin" : ""}`} />
                    {testing ? "检测中..." : "已启动，重新检测"}
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={handleTest}
                disabled={testing || !url.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-border-subtle text-zinc-200"
              >
                <Wifi className="w-3.5 h-3.5" />
                {testing ? "测试中..." : "测试连通性"}
              </button>
              <button
                onClick={handleAddOrUpdate}
                disabled={!url.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                保存并切换
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
