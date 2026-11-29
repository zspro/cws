// Panels.tsx —— 模态面板：新建会话 / 渠道管理 / 后端与网关 / 会话备注 / 项目。
// 统一走 HeroUI Modal（焦点陷阱、Esc、点遮罩关闭由组件负责），内容用
// Fieldset + Input + NativeSelect + ComboBox + Card；删除确认走 AlertDialog。
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { AlertDialog, Button, Card, Chip, ComboBox, Fieldset, Input, ListBox, Modal } from "@heroui/react";
import { NativeSelect } from "@heroui-pro/react/native-select";
import { AGENT_OPTIONS, PERM_OPTIONS, store, useStore } from "../store";
import type { Backend, Channel, Project } from "../types";

function Field({ label, children, className }: {
  label: string; children: ReactNode; className?: string;
}) {
  return (
    <Fieldset className={"gap-1.5 " + (className || "")}>
      <Fieldset.Legend className="text-[12.5px] font-medium text-muted">{label}</Fieldset.Legend>
      {children}
    </Fieldset>
  );
}

/** 删除类操作统一确认框（AlertDialog：焦点陷阱、Esc、aria alertdialog） */
export function ConfirmDialog({ open, onOpenChange, title, body, confirmLabel, onConfirm }: {
  open: boolean; onOpenChange: (v: boolean) => void;
  title: string; body?: ReactNode; confirmLabel: string; onConfirm: () => void;
}) {
  return (
    <AlertDialog isOpen={open} onOpenChange={onOpenChange}>
      <AlertDialog.Backdrop>
        <AlertDialog.Container placement="center" size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{title}</AlertDialog.Heading>
            </AlertDialog.Header>
            {body ? <AlertDialog.Body className="text-[12.5px] leading-relaxed text-muted">{body}</AlertDialog.Body> : null}
            <AlertDialog.Footer>
              <Button slot="close" variant="ghost">取消</Button>
              <Button slot="close" variant="danger" onPress={onConfirm}>{confirmLabel}</Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}

/** 模型输入：可选建议列表，也可手填任意名字（ComboBox allowsCustomValue） */
function ModelField({ label, value, onChange, placeholder, suggestions }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; suggestions?: string[];
}) {
  if (!suggestions?.length) {
    return (
      <Field label={label}>
        <Input className="h-9 w-full text-[13px]" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      </Field>
    );
  }
  return (
    <Field label={label}>
      <ComboBox
        fullWidth
        allowsCustomValue
        menuTrigger="input"
        inputValue={value}
        onInputChange={onChange}
        className="text-[13px]"
      >
        <ComboBox.InputGroup className="h-9">
          <Input placeholder={placeholder} />
          <ComboBox.Trigger />
        </ComboBox.InputGroup>
        <ComboBox.Popover>
          <ListBox>
            {suggestions.map((m) => (
              <ListBox.Item key={m} id={m} textValue={m}>{m}<ListBox.ItemIndicator /></ListBox.Item>
            ))}
          </ListBox>
        </ComboBox.Popover>
      </ComboBox>
    </Field>
  );
}

export function Shell({ title, onClose, children, wide, busy, description }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean; busy?: boolean; description?: ReactNode;
}) {
  // busy 期间（如创建会话在途）不响应关闭：否则回包到了也没处落
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal isOpen onOpenChange={(open) => { if (!open) close(); }}>
      <Modal.Backdrop isDismissable={!busy}>
        <Modal.Container placement="top" scroll="inside" size={wide ? "lg" : "md"}>
          <Modal.Dialog className={wide ? "mt-[6vh] max-w-[min(780px,calc(100vw-24px))]" : "mt-[6vh] max-w-[min(540px,calc(100vw-24px))]"}>
            <Modal.CloseTrigger className="text-muted" isDisabled={busy} />
            <Modal.Header className="pe-8">
              <Modal.Heading className="text-[15px] font-semibold tracking-tight">{title}</Modal.Heading>
              {description ? <div className="mt-1 text-[12.5px] text-muted">{description}</div> : null}
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-3.5">{children}</Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

// ---------- 新建会话 ----------
const SID_OK = /^[A-Za-z0-9_-]{1,64}$/;

export function NewSessionPanel() {
  const st = useStore();
  const [sid, setSid] = useState("");
  // 默认 codebuddy：这台服务器上 claude/codex 的二进制并不存在（spawn ENOENT），
  // 默认 claude 只会建出一个永远起不来的会话
  const [backend, setBackend] = useState<Backend>("codebuddy");
  const [channel, setChannel] = useState("");
  const [model, setModel] = useState("");
  const [perm, setPerm] = useState("default");
  const [agent, setAgent] = useState("ptc");
  const [gateway, setGateway] = useState(st.backends?.gateways[0]?.name || "openclaw");
  const [remote, setRemote] = useState("");
  const [project, setProject] = useState(store.newSessionProject || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setPerm((PERM_OPTIONS[backend] || PERM_OPTIONS.claude)[0][0]);
    setChannel("");
  }, [backend]);

  const sidBad = !!sid.trim() && !SID_OK.test(sid.trim());
  const chans = store.channelsForBackend(backend);
  const cb = backend === "codebuddy" || backend === "codebuddy-tui";
  const codebuddyModels = cb ? (st.backends?.models?.codebuddy || []) : [];

  const submit = async () => {
    if (busy) return;
    if (sidBad) { setErr("会话 ID 只能用字母、数字、-、_，最长 64 位"); return; }
    setErr("");
    setBusy(true);
    const ok = await store.createSession({
      session_id: sid, backend, channel, model, permission_mode: perm,
      agent_mode: cb ? agent || undefined : undefined,
      gateway, remote_key: remote, project: project || undefined,
    });
    setBusy(false);
    if (ok) store.setModal(null); // 失败原因已由 store 弹出，弹窗留着方便改了再建
  };

  return (
    <Shell title="新建会话" description="每个会话是一个独立的工作目录和一段对话" onClose={() => store.setModal(null)} busy={busy}>
      <Field label="项目（工作目录）">
        <NativeSelect fullWidth>
          <NativeSelect.Trigger value={project} onChange={(e) => setProject(e.target.value)}>
            <NativeSelect.Option value="">（不归属项目 · 独立目录）</NativeSelect.Option>
            {(st.projects || []).map((pr) => <NativeSelect.Option key={pr.id} value={pr.id}>{pr.name} · {pr.path}</NativeSelect.Option>)}
            <NativeSelect.Indicator />
          </NativeSelect.Trigger>
        </NativeSelect>
      </Field>
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="后端">
          <NativeSelect fullWidth>
            <NativeSelect.Trigger value={backend} onChange={(e) => setBackend(e.target.value as Backend)}>
              <NativeSelect.Option value="claude">claude CLI · 本地</NativeSelect.Option>
              <NativeSelect.Option value="codex">codex CLI · 本地</NativeSelect.Option>
              <NativeSelect.Option value="codebuddy">codebuddy CLI · 本地（对话卡片）</NativeSelect.Option>
              <NativeSelect.Option value="codebuddy-tui">codebuddy CLI · 本地（TUI 终端）</NativeSelect.Option>
              <NativeSelect.Option value="openclaw">openclaw · 远程 OpenClaw 网关</NativeSelect.Option>
              <NativeSelect.Indicator />
            </NativeSelect.Trigger>
          </NativeSelect>
        </Field>
        <Field label="会话 ID（留空自动生成）">
          <Input
            className="h-9 w-full font-mono text-[13px]"
            value={sid}
            data-invalid={sidBad || undefined}
            aria-invalid={sidBad || undefined}
            onChange={(e) => { setSid(e.target.value); setErr(""); }}
            placeholder="mychat"
          />
          {sidBad && <p className="text-[12px] text-danger">只能用字母、数字、-、_，最长 64 位</p>}
        </Field>
      </div>
      {backend === "openclaw" && (
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field label="网关（config.json 的 gateways）">
            <NativeSelect fullWidth>
              <NativeSelect.Trigger value={gateway} onChange={(e) => setGateway(e.target.value)}>
                {(st.backends?.gateways || []).map((g) => <NativeSelect.Option key={g.name} value={g.name}>{g.name}</NativeSelect.Option>)}
                {!st.backends?.gateways.length && <NativeSelect.Option value="openclaw">openclaw</NativeSelect.Option>}
                <NativeSelect.Indicator />
              </NativeSelect.Trigger>
            </NativeSelect>
          </Field>
          <Field label="远程会话 key（留空 = 新建/自动）">
            <Input className="h-9 w-full text-[13px]" value={remote} onChange={(e) => setRemote(e.target.value)} placeholder="如 agent:main:xxx" />
          </Field>
        </div>
      )}
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="渠道">
          {backend === "openclaw" ? (
            <NativeSelect fullWidth>
              <NativeSelect.Trigger disabled>
                <NativeSelect.Option value="">（不适用，模型填裸名）</NativeSelect.Option>
                <NativeSelect.Indicator />
              </NativeSelect.Trigger>
            </NativeSelect>
          ) : (
            <NativeSelect fullWidth>
              <NativeSelect.Trigger value={channel} onChange={(e) => setChannel(e.target.value)}>
                <NativeSelect.Option value="">（默认渠道）</NativeSelect.Option>
                {chans.map((c) => <NativeSelect.Option key={c.name} value={c.name}>{c.label || c.name}</NativeSelect.Option>)}
                {!chans.length && <NativeSelect.Option value="" disabled>无兼容渠道（可留空用机器默认）</NativeSelect.Option>}
                <NativeSelect.Indicator />
              </NativeSelect.Trigger>
            </NativeSelect>
          )}
        </Field>
        <ModelField
          label="模型（留空 = 渠道默认）"
          value={model}
          onChange={setModel}
          placeholder={cb ? "选择或输入模型，如 glm-5.3-flash" : "如 glm-5.3-flash / openclaw/default"}
          suggestions={cb && codebuddyModels.length > 0 ? codebuddyModels : undefined}
        />
      </div>
      <div className="grid gap-3.5 sm:grid-cols-2">
        {cb && (
          <Field label="Agent 模式">
            <NativeSelect fullWidth>
              <NativeSelect.Trigger value={agent} onChange={(e) => setAgent(e.target.value)}>
                {AGENT_OPTIONS.map(([v, l]) => <NativeSelect.Option key={v} value={v}>{l}</NativeSelect.Option>)}
                <NativeSelect.Indicator />
              </NativeSelect.Trigger>
            </NativeSelect>
          </Field>
        )}
        <Field label="权限">
          <NativeSelect fullWidth>
            <NativeSelect.Trigger value={perm} onChange={(e) => setPerm(e.target.value)}>
              {(PERM_OPTIONS[backend] || PERM_OPTIONS.claude).map(([v, l]) => <NativeSelect.Option key={v} value={v}>{l}</NativeSelect.Option>)}
              <NativeSelect.Indicator />
            </NativeSelect.Trigger>
          </NativeSelect>
        </Field>
      </div>
      {err ? <div className="text-[12.5px] text-danger">{err}</div> : null}
      {/* 小屏弹窗要滚动时，操作行吸底，不用滚到底才看得到「创建」 */}
      <div className="sticky bottom-0 z-10 -mb-4 flex items-center justify-end gap-2 border-t border-separator bg-overlay pt-3.5 pb-4">
        <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => store.setModal(null)}>取消</Button>
        <Button size="sm" variant="primary" isDisabled={sidBad} isPending={busy} onPress={submit}>
          {busy ? "创建中…" : "创建会话"}
        </Button>
      </div>
    </Shell>
  );
}

// ---------- 渠道管理 ----------
interface ChanDraft {
  name: string; label: string; base_url: string; protocol: string; wire_api: string; model: string; api_key: string;
}

const emptyDraft: ChanDraft = {
  name: "", label: "", base_url: "", protocol: "auto", wire_api: "responses", model: "", api_key: "",
};

export function ChannelsPanel() {
  const st = useStore();
  const [editing, setEditing] = useState<string | null>(null); // null = 关闭表单；'' = 新增；其他 = 编辑名
  const [draft, setDraft] = useState<ChanDraft>(emptyDraft);
  const [delChan, setDelChan] = useState<string | null>(null);

  const openForm = (c?: Channel) => {
    setEditing(c ? c.name : "");
    setDraft(c ? {
      name: c.name, label: c.label || "", base_url: c.base_url || "",
      protocol: c.protocol || "auto", wire_api: c.wire_api || "responses",
      model: c.model || "", api_key: "",
    } : emptyDraft);
  };

  const formChannel = editing || draft.name.trim();

  const save = () => {
    if (!draft.name.trim()) { store.toast("请填写渠道名称", "err"); return; }
    store.send("channels.save", {
      name: draft.name.trim(), label: draft.label.trim(), base_url: draft.base_url.trim(),
      protocol: draft.protocol, wire_api: draft.wire_api, model: draft.model.trim(),
      api_key: draft.api_key.trim(), // 留空 = 保留
    });
  };

  return (
    <Shell title="上游渠道与模型" onClose={() => store.setModal(null)} wide>
      <div className="flex flex-col gap-2">
        {st.channels.map((c) => (
          <Card key={c.name} variant="secondary" className="flex-row flex-wrap items-center gap-1.5 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
                {c.label || c.name}
                <Chip size="sm" variant="soft">{c.name}</Chip>
                {c.default ? <Chip size="sm" variant="primary" color="accent">默认</Chip> : null}
              </div>
              <div className="mt-0.5 truncate text-[12px] text-muted">
                {c.base_url} · {c.protocol}/{c.wire_api || "responses"}
                {c.model ? " · " + c.model : ""}
                {c.key_tail ? " · key…" + c.key_tail : " · 无key"}
                {" · models:" + ((c.models || []).length || "-")}
              </div>
            </div>
            <Button size="sm" variant="ghost" onPress={() => store.send("channels.set_default", { channel: c.name })}>默认</Button>
            <Button size="sm" variant="ghost" onPress={() => store.sendSlow("channel.test", { channel: c.name, model: c.model })}>测试</Button>
            <Button size="sm" variant="ghost" onPress={() => openForm(c)}>编辑</Button>
            <Button size="sm" variant="danger-soft" onPress={() => setDelChan(c.name)}>删</Button>
          </Card>
        ))}
        {!st.channels.length && <div className="text-[12.5px] text-muted">还没有渠道，点下方新增。</div>}
      </div>
      <ConfirmDialog
        open={delChan !== null}
        onOpenChange={(v) => { if (!v) setDelChan(null); }}
        title={"删除渠道 " + delChan + "？"}
        body="渠道配置立即从桥端移除，正在使用它的会话会回退到默认渠道。"
        confirmLabel="删除"
        onConfirm={() => { if (delChan) store.send("channels.delete", { channel: delChan }); setDelChan(null); }}
      />
      {editing === null ? (
        <Button size="sm" variant="secondary" className="self-start" onPress={() => openForm()}>＋ 新增渠道</Button>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-separator bg-surface-secondary/60 p-3">
          <div className="text-[13px] font-semibold">{editing ? "编辑渠道：" + editing : "新增渠道"}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="名称"><Input className="h-9 w-full text-[13px]" value={draft.name} disabled={!!editing} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
            <Field label="显示名"><Input className="h-9 w-full text-[13px]" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></Field>
            <Field label="Base URL"><Input className="h-9 w-full text-[13px]" value={draft.base_url} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} placeholder="https://api.xxx.com/v1" /></Field>
            <Field label="协议">
              <NativeSelect fullWidth>
                <NativeSelect.Trigger value={draft.protocol} onChange={(e) => setDraft({ ...draft, protocol: e.target.value })}>
                  <NativeSelect.Option value="anthropic">anthropic · /v1/messages（claude 后端）</NativeSelect.Option>
                  <NativeSelect.Option value="openai">openai · /v1/responses（codex 后端）</NativeSelect.Option>
                  <NativeSelect.Option value="auto">auto · 双协议</NativeSelect.Option>
                  <NativeSelect.Indicator />
                </NativeSelect.Trigger>
              </NativeSelect>
            </Field>
            <Field label="wire API">
              <NativeSelect fullWidth>
                <NativeSelect.Trigger value={draft.wire_api} onChange={(e) => setDraft({ ...draft, wire_api: e.target.value })}>
                  <NativeSelect.Option value="responses">responses（推荐，codex ≥0.135 必选）</NativeSelect.Option>
                  <NativeSelect.Option value="chat">chat（旧版 codex / 其他兼容端）</NativeSelect.Option>
                  <NativeSelect.Indicator />
                </NativeSelect.Trigger>
              </NativeSelect>
            </Field>
            <Field label="默认模型"><Input className="h-9 w-full text-[13px]" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} /></Field>
            <Field label="API Key" className="sm:col-span-2">
              <Input
                className="h-9 w-full text-[13px]"
                type="password"
                value={draft.api_key}
                onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
                placeholder={editing && st.channels.find((c) => c.name === editing)?.key_tail
                  ? "已配置（尾号" + st.channels.find((c) => c.name === editing)?.key_tail + "），留空保留"
                  : "API Key"}
              />
            </Field>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onPress={() => setEditing(null)}>取消</Button>
            <Button size="sm" variant="ghost" onPress={() => formChannel && store.sendSlow("channel.test", { channel: formChannel, model: draft.model })}>测试连通</Button>
            <Button size="sm" variant="ghost" onPress={() => formChannel && store.sendSlow("channel.models", { channel: formChannel })}>拉取模型</Button>
            <Button size="sm" variant="primary" onPress={save}>保存</Button>
          </div>
        </div>
      )}
    </Shell>
  );
}

// ---------- 后端与网关 ----------
interface GwDraft { name: string; url: string; agent: string; token: string; token_tail?: string }

export function BackendsPanel() {
  const st = useStore();
  const [claudeBin, setClaudeBin] = useState("");
  const [codexBin, setCodexBin] = useState("");
  const [codebuddyBin, setCodebuddyBin] = useState("");
  const [defaultBackend, setDefaultBackend] = useState<Backend>("claude");
  const [gws, setGws] = useState<GwDraft[]>([]);
  const [gwForm, setGwForm] = useState<GwDraft | null>(null);

  // 打开时 / backends 帧到达时：以服务端为准重播本地可编辑副本
  useEffect(() => {
    if (!st.backends) return;
    setClaudeBin(st.backends.claude_bin);
    setCodexBin(st.backends.codex_bin);
    setCodebuddyBin(st.backends.codebuddy_bin || "codebuddy");
    setDefaultBackend(st.backends.default_backend);
    setGws(st.backends.gateways.map((g) => ({
      name: g.name, url: g.url, agent: g.agent || "main", token: "", token_tail: g.token_tail,
    })));
  }, [st.backends]);

  const saveGwForm = () => {
    if (!gwForm) return;
    if (!gwForm.name.trim()) { store.toast("请填写网关名称", "err"); return; }
    const entry: GwDraft = {
      ...gwForm,
      name: gwForm.name.trim(), url: gwForm.url.trim(),
      agent: gwForm.agent.trim() || "main",
    };
    setGws((prev) => {
      const i = prev.findIndex((g) => g.name === entry.name);
      if (i >= 0) {
        const next = [...prev];
        // 编辑已有网关时未填新 token = 保留旧的（发送空串，服务端 keep）
        next[i] = { ...entry, token: entry.token || "" };
        return next;
      }
      return [...prev, entry];
    });
    setGwForm(null);
  };

  const saveAll = () => {
    store.send("backends.save", {
      claude_bin: claudeBin.trim(),
      codex_bin: codexBin.trim(),
      codebuddy_bin: codebuddyBin.trim(),
      default_backend: defaultBackend,
      gateways: gws.map((g) => ({ name: g.name, url: g.url, agent: g.agent, token: g.token || "" })),
    });
  };

  return (
    <Shell title="后端与网关" onClose={() => store.setModal(null)} wide>
      <h3 className="text-[13px] font-semibold tracking-tight">本地 CLI 后端</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="claude CLI 路径"><Input className="h-9 w-full text-[13px]" value={claudeBin} onChange={(e) => setClaudeBin(e.target.value)} placeholder="/usr/local/bin/claude" /></Field>
        <Field label="codex CLI 路径"><Input className="h-9 w-full text-[13px]" value={codexBin} onChange={(e) => setCodexBin(e.target.value)} placeholder="codex" /></Field>
        <Field label="codebuddy CLI 路径"><Input className="h-9 w-full text-[13px]" value={codebuddyBin} onChange={(e) => setCodebuddyBin(e.target.value)} placeholder="codebuddy" /></Field>
        <Field label="默认后端">
          <NativeSelect fullWidth>
            <NativeSelect.Trigger value={defaultBackend} onChange={(e) => setDefaultBackend(e.target.value as Backend)}>
              <NativeSelect.Option value="claude">claude</NativeSelect.Option>
              <NativeSelect.Option value="codex">codex</NativeSelect.Option>
              <NativeSelect.Option value="codebuddy">codebuddy</NativeSelect.Option>
              <NativeSelect.Option value="openclaw">openclaw</NativeSelect.Option>
              <NativeSelect.Indicator />
            </NativeSelect.Trigger>
          </NativeSelect>
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onPress={() => store.sendSlow("backends.test", { target: "claude" })}>测试 claude</Button>
        <Button size="sm" variant="ghost" onPress={() => store.sendSlow("backends.test", { target: "codex" })}>测试 codex</Button>
        <Button size="sm" variant="ghost" onPress={() => store.sendSlow("backends.test", { target: "codebuddy" })}>测试 codebuddy</Button>
      </div>

      <h3 className="text-[13px] font-semibold tracking-tight">远程网关（OpenClaw）</h3>
      <div className="flex flex-col gap-2">
        {gws.map((g) => (
          <Card key={g.name} variant="secondary" className="flex-row flex-wrap items-center gap-1.5 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{g.name}</div>
              <div className="mt-0.5 truncate text-[12px] text-muted">
                {g.url} · agent:{g.agent}
                {g.token_tail ? " · token…" + g.token_tail : " · 无token"}
              </div>
            </div>
            <Button size="sm" variant="ghost" onPress={() => store.sendSlow("backends.test", { target: "openclaw:" + g.name })}>测试</Button>
            <Button size="sm" variant="ghost" onPress={() => setGwForm({ ...g, token: "" })}>编辑</Button>
            <Button size="sm" variant="danger-soft" onPress={() => setGws((prev) => prev.filter((x) => x.name !== g.name))}>删</Button>
          </Card>
        ))}
        {!gws.length && <div className="text-[12.5px] text-muted">还没有网关。</div>}
      </div>
      {gwForm === null ? (
        <Button size="sm" variant="secondary" className="self-start" onPress={() => setGwForm({ name: "", url: "", agent: "main", token: "" })}>＋ 新增网关</Button>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-separator bg-surface-secondary/60 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="名称"><Input className="h-9 w-full text-[13px]" value={gwForm.name} disabled={!!gws.find((g) => g.name === gwForm.name)} onChange={(e) => setGwForm({ ...gwForm, name: e.target.value })} placeholder="openclaw" /></Field>
            <Field label="URL"><Input className="h-9 w-full text-[13px]" value={gwForm.url} onChange={(e) => setGwForm({ ...gwForm, url: e.target.value })} placeholder="ws://host:18789" /></Field>
            <Field label="Agent"><Input className="h-9 w-full text-[13px]" value={gwForm.agent} onChange={(e) => setGwForm({ ...gwForm, agent: e.target.value })} placeholder="main" /></Field>
            <Field label="Token">
              <Input
                className="h-9 w-full text-[13px]"
                type="password"
                value={gwForm.token}
                onChange={(e) => setGwForm({ ...gwForm, token: e.target.value })}
                placeholder={gwForm.token_tail ? "已配置（尾号" + gwForm.token_tail + "），留空保留" : "Token"}
              />
            </Field>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onPress={() => setGwForm(null)}>取消</Button>
            <Button size="sm" variant="ghost" onPress={() => gwForm.name.trim() && store.sendSlow("backends.test", { target: "openclaw:" + gwForm.name.trim() })}>测试连接</Button>
            <Button size="sm" variant="primary" onPress={saveGwForm}>保存网关</Button>
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-separator pt-3">
        <Button size="sm" variant="ghost" onPress={() => store.setModal(null)}>关闭</Button>
        <Button size="sm" variant="primary" onPress={saveAll}>保存全部</Button>
      </div>
    </Shell>
  );
}

// ---------- 会话备注 ----------
export function RemarkPanel({ sid }: { sid: string }) {
  const st = useStore();
  const info = st.sessions.get(sid)?.info;
  const [text, setText] = useState(info?.remark || "");
  useEffect(() => { setText(info?.remark || ""); }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Shell title="会话备注" onClose={() => store.setModal(null)}>
      <p className="text-[12.5px] leading-relaxed text-muted">备注显示在会话列表里（最长 60 字），不进入模型上下文。</p>
      <Input
        className="h-9 w-full text-[13px]"
        value={text}
        maxLength={60}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { store.setRemark(sid, text); store.setModal(null); } }}
        placeholder="如：手表专用 / 跑构建的那个"
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onPress={() => store.setModal(null)}>取消</Button>
        <Button size="sm" variant="primary" onPress={() => { store.setRemark(sid, text); store.setModal(null); }}>保存</Button>
      </div>
    </Shell>
  );
}

// ---------- 项目（工作目录）新建/编辑 ----------
export function ProjectPanel({ project }: { project?: Project }) {
  const st = useStore();
  const editing = !!project;
  const [name, setName] = useState(project?.name || "");
  const [dir, setDir] = useState(project?.path || "");
  const [delOpen, setDelOpen] = useState(false);
  const submit = () => {
    if (!dir.trim()) { store.toast("工作目录必填", "err"); return; }
    if (editing && project) store.updateProject(project.id, { name: name.trim(), path: dir.trim() });
    else store.createProject(name, dir);
    store.setModal(null);
  };
  return (
    <Shell title={editing ? "项目设置" : "新建项目"} onClose={() => store.setModal(null)}>
      <Field label="名称（留空 = 用目录名）">
        <Input className="h-9 w-full text-[13px]" value={name} onChange={(e) => setName(e.target.value)} placeholder="PStore" />
      </Field>
      <Field label="工作目录（绝对路径，不存在会自动创建；留空 = 默认根目录/名称）">
        <Input
          className="h-9 w-full text-[13px]"
          value={dir}
          onChange={(e) => setDir(e.target.value)}
          placeholder={((st.projectsRoot || "") + "/" + (name || "项目名"))}
        />
      </Field>
      <div className="text-[12px] text-muted">默认根目录：{st.projectsRoot || "（未配置 projects_root，需填完整路径）"}</div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {editing && project && (
          <Button size="sm" variant="danger-soft" className="mr-auto" onPress={() => setDelOpen(true)}>删除项目</Button>
        )}
        <Button size="sm" variant="ghost" onPress={() => store.setModal(null)}>取消</Button>
        <Button size="sm" variant="primary" onPress={submit}>{editing ? "保存" : "创建"}</Button>
      </div>
      <ConfirmDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title={"解除项目 " + project?.name + "？"}
        body="不会删除磁盘目录，会话归到未分类。"
        confirmLabel="解除"
        onConfirm={() => {
          if (project) store.deleteProject(project.id);
          store.setModal(null);
        }}
      />
    </Shell>
  );
}
