// Composer.tsx —— 输入区：PromptInput 承载自动增高、Enter 发送、
// 粘贴/拖入图片（claude / codebuddy，≤3 张 × 6MB）、运行中变停止按钮。
import { useState } from "react";
import { Button } from "@heroui/react";
import { PromptInput } from "@heroui-pro/react/prompt-input";
import { ModelSelector } from "@heroui-pro/react/model-selector";
import type { ModelSelectorModel } from "@heroui-pro/react/model-selector";
import { store, useStore } from "../store";
import type { ImgAttachment, SessionInfo } from "../types";
import { IconImage, IconX } from "../icons";
import { modelIcon } from "../model-icons";

const MAX_IMAGES = 3;
const MAX_BYTES = 6 * 1024 * 1024;
const OK_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const BACKEND_LABEL: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  codebuddy: "CodeBuddy",
  "codebuddy-tui": "CodeBuddy",
};

/** 「默认模型」的哨兵 id：空渠道 + 空模型 = 交给后端默认 */
const DEFAULT_MODEL_ID = "\u0001";

/** 模型选择（原在顶栏，现在收在输入区工具栏的发送键左侧）。
 *  按渠道分组：官方服务 + 当前后端能用的渠道（krio / krio-oai 这类同名模型
 *  只出现协议对得上的那个）。选项 id = 渠道\u0001模型，渠道明确下发。 */
function ModelPicker({ info }: { info: SessionInfo }) {
  const st = useStore();
  if (info.backend === "openclaw") return null;
  const groups: { channel: string; label: string; base: string; models: string[] }[] = [];
  const push = (g: { models: string[] }, m?: string | null) => {
    if (m && !g.models.includes(m)) g.models.push(m);
  };
  const officialLabel = (BACKEND_LABEL[info.backend] || "内置") + " 内置";
  const official = { channel: "", label: officialLabel, base: "", models: [] as string[] };
  const bundled = (st.backends?.models as Record<string, string[] | undefined> | undefined)?.[info.backend] || [];
  for (const m of bundled) push(official, m);
  groups.push(official);
  for (const c of store.channelsForBackend(info.backend)) {
    const g = { channel: c.name, label: c.label || c.name, base: c.base_url || "", models: [] as string[] };
    push(g, c.model);
    for (const m of c.models || []) push(g, m);
    for (const m of st.models || []) if (m.channel === c.name) push(g, m.model);
    groups.push(g);
  }

  // 会话里的模型不一定在目录里（手填的裸名）：补进对应渠道组，组不存在就单开一组
  const ch0 = info.channel || "";
  const known = groups.some((g) => g.channel === ch0 && g.models.includes(info.model || ""));
  if (info.model && !known) {
    const g = groups.find((x) => x.channel === ch0);
    if (g) g.models.unshift(info.model);
    else groups.push({ channel: ch0, label: ch0 || "自定义", base: "", models: [info.model] });
  }

  const models: ModelSelectorModel[] = [{
    id: DEFAULT_MODEL_ID,
    name: "默认模型",
    shortName: "默认模型",
    provider: officialLabel,
    description: "由后端默认渠道和模型接管",
    icon: modelIcon(officialLabel, info.model),
  }];
  for (const g of groups) {
    for (const m of g.models) {
      models.push({ id: g.channel + "\u0001" + m, name: m, shortName: m, provider: g.label, icon: modelIcon(g.channel, g.label, g.base, m) });
    }
  }

  return (
    <ModelSelector
      className="text-[13px] [--model-selector-name-max-width:200px]"
      labels={{ trigger: "模型", searchPlaceholder: "搜索模型", title: "模型" }}
      models={models}
      value={info.model ? ch0 + "\u0001" + info.model : DEFAULT_MODEL_ID}
      onChange={(id) => {
        if (id === DEFAULT_MODEL_ID) { store.applyModel(info.session_id, "", "", true); return; }
        const [ch, m] = id.split("\u0001");
        store.applyModel(info.session_id, ch, m, !ch);
      }}
    >
      <span className="inline-flex min-w-0" title="只影响当前会话">
        <ModelSelector.Trigger className="max-w-[46vw] sm:max-w-[240px]" />
      </span>
      <ModelSelector.Popover>
        <ModelSelector.Search />
        <ModelSelector.List title={null} />
      </ModelSelector.Popover>
    </ModelSelector>
  );
}

interface PendingImg extends ImgAttachment {
  name: string;
  url: string; // data: 预览
}

export default function Composer() {
  const st = useStore();
  const s = st.current ? st.sessions.get(st.current) : undefined;
  const [text, setText] = useState("");
  const [images, setImages] = useState<PendingImg[]>([]);
  const [dragOver, setDragOver] = useState(false);

  if (!s) return null;
  const running = !!s.info.turn_active;
  const canImage = ["claude", "codebuddy"].includes(s.info.backend);
  // ptc/minimal 的 REPL 嵌套审批在 headless 里没有宿主：这个会话弹不出问卡，
  // 只能切到 TUI（终端自己就是审批宿主）。
  const askUnreachable = s.info.backend === "codebuddy"
    && ["ptc", "minimal"].includes(s.info.agent_mode || "ptc");

  const addFiles = (files: File[]) => {
    const imgs = files.filter((f) => OK_TYPES.has(f.type));
    if (!imgs.length) { store.toast("仅支持 png / jpeg / gif / webp 图片", "err"); return; }
    const room = MAX_IMAGES - images.length;
    if (room <= 0) { store.toast(`最多 ${MAX_IMAGES} 张图片`, "err"); return; }
    const take = imgs.slice(0, room);
    if (imgs.length > room) store.toast(`最多 ${MAX_IMAGES} 张图片，已截取前 ${room} 张`, "err");
    take.forEach((f) => {
      if (f.size > MAX_BYTES) {
        store.toast(`图片 ${f.name} 超过 6MB，已跳过`, "err");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result || "");
        const m = /^data:([^;]+);base64,(.*)$/s.exec(url);
        if (!m) return;
        setImages((prev) => [...prev, { name: f.name, media_type: m[1], data: m[2], url }]);
      };
      reader.readAsDataURL(f);
    });
  };

  const doSend = () => {
    if (running) return;
    if (!text.trim() && !images.length) return;
    const ok = store.sendText(
      text,
      images.length ? images.map(({ media_type, data }) => ({ media_type, data })) : undefined,
    );
    if (ok) {
      setText("");
      setImages([]);
    }
  };

  return (
    <div className="px-3 pb-3 pt-1 sm:px-5">
      {/* 输入区与消息流同宽，左右有界不散 */}
      {askUnreachable && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12.5px] text-warning">
          <span>PTC / 极简模式的问卡、权限框在对话视图里弹不出来</span>
          <Button
            size="sm"
            variant="secondary"
            className="border-warning/40 bg-transparent text-warning hover:bg-warning/15"
            onPress={() => store.switchBackend(s.info.session_id, "codebuddy-tui")}
          >
            切到终端
          </Button>
        </div>
      )}

      <div
        className={"rounded-xl transition-shadow " + (dragOver ? "ring-2 ring-accent/50" : "")}
        onKeyDownCapture={(e) => {
          // PromptInput 内部不判输入法组合态；中文候选框的回车会在提交后被这里再发一次。
          // 组合态直接截住传播，别让它走到 PromptInput 自带的 Enter → onSubmit。
          if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) {
            e.stopPropagation();
          }
        }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <PromptInput
          value={text}
          onValueChange={setText}
          onSubmit={doSend}
          onStop={() => store.stop()}
          status={running ? "streaming" : "ready"}
          layout="stacked"
          maxHeight={180}
        >
          <PromptInput.Shell>
            <PromptInput.Content>
              {images.length ? (
                <div className="flex flex-wrap gap-2 px-3 pt-3">
                  {images.map((im, i) => (
                    <span
                      key={i}
                      title={im.name}
                      className="relative block size-14 overflow-hidden rounded-lg border border-border bg-surface-secondary"
                    >
                      <img src={im.url} alt={im.name} className="size-full object-cover" />
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label={"移除 " + im.name}
                        onPress={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                        className="absolute right-0.5 top-0.5 size-4 min-w-0 rounded-full bg-foreground/70 text-background hover:bg-danger"
                      >
                        <IconX size={10} />
                      </Button>
                    </span>
                  ))}
                </div>
              ) : null}
              <PromptInput.TextArea
                placeholder={running
                  ? "生成中…（可停止）"
                  : canImage
                    ? "输入消息，Enter 发送 · 可粘贴图片"
                    : "输入消息，Enter 发送"}
                onPaste={(e) => {
                  const files = Array.from(e.clipboardData.files || []);
                  if (files.some((f) => f.type.startsWith("image/"))) {
                    e.preventDefault();
                    addFiles(files);
                  }
                }}
              />
            </PromptInput.Content>
            <PromptInput.Toolbar>
              <PromptInput.ToolbarStart>
                <label
                  title={canImage ? "添加图片" : "仅 claude / codebuddy 后端支持图片"}
                  className={
                    "inline-grid size-8 cursor-pointer place-items-center rounded-full text-muted transition-colors hover:bg-surface-secondary hover:text-foreground "
                    + (canImage ? "" : "pointer-events-none opacity-40")
                  }
                >
                  <IconImage size={17} />
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    multiple
                    hidden
                    disabled={!canImage || running}
                    onChange={(e) => {
                      addFiles(Array.from(e.target.files || []));
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              </PromptInput.ToolbarStart>
              <PromptInput.ToolbarEnd>
                <ModelPicker info={s.info} />
                <PromptInput.Send isDisabled={running ? undefined : !text.trim() && !images.length} />
              </PromptInput.ToolbarEnd>
            </PromptInput.Toolbar>
          </PromptInput.Shell>
          <PromptInput.Footer>
            <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
              <span
                className={"size-1.5 rounded-full transition-colors " + (st.connected ? "bg-success" : "bg-muted/50")}
                title={st.connected ? "已连接" : "重连中…"}
              />
              {st.connected ? "Enter 发送 · Shift+Enter 换行" : "连接已断开，正在重连…"}
            </span>
          </PromptInput.Footer>
        </PromptInput>
      </div>
    </div>
  );
}
