// ChatHead.tsx —— 单排顶栏（Pro Navbar）：侧栏开关 / 标题 / 停止·终端·齿轮·删除 / 新建。
// 卡西管理台视图时标题固定为"卡西"；会话视图同旧（设置卡收在齿轮里）。
import { useEffect, useState } from "react";
import { Button, Chip, ComboBox, Input, Label, ListBox, Popover } from "@heroui/react";
import { Navbar } from "@heroui-pro/react/navbar";
import { NativeSelect } from "@heroui-pro/react/native-select";
import { Sidebar } from "@heroui-pro/react/sidebar";
import { AGENT_OPTIONS, PERM_OPTIONS, store, useStore } from "../store";
import { ConfirmDialog } from "./Panels";
import { IconGear, IconPlus, IconStop, IconTerminal, IconTrash, IconWatch } from "../icons";

export default function ChatHead() {
  const st = useStore();
  const inKx = st.view === "kx";
  const s = st.current ? st.sessions.get(st.current) : null;
  const info = s?.info;
  const [model, setModel] = useState("");
  const [setOpen, setSetOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const cb = info?.backend === "codebuddy" || info?.backend === "codebuddy-tui";
  const codebuddyModels = cb ? (st.backends?.models?.codebuddy || []) : [];

  useEffect(() => { setModel(info?.model || ""); }, [st.current, info?.model]);
  useEffect(() => { if (inKx) setSetOpen(false); }, [inKx]);

  const meta = info
    ? (info.model || "默认模型")
      + (info.queued ? ` · 排队 #${info.queue_position ?? "…"}` : info.compacting ? " · 压缩中" : info.turn_active ? " · 运行中" : "")
    : "";

  return (
    <Navbar height="2.875rem" maxWidth="full" className="shrink-0">
      <Navbar.Header className="border-b border-separator px-3 sm:px-6">
      <Navbar.Content className="w-full min-w-0 gap-2.5">
        <Sidebar.Trigger aria-label="切换侧栏" className="text-muted" />

      {inKx ? (
        <div className="flex min-w-0 flex-col">
          <span className="text-[13px] font-semibold text-accent">卡西</span>
          <span className="truncate text-[11.5px] text-muted">桥管理助手 · 会话 / 渠道 / 更新</span>
        </div>
      ) : info ? (
        <>
          <div className="flex min-w-0 flex-1 items-baseline gap-2" title={meta || undefined}>
            {info.remark ? (
              <Chip size="sm" variant="soft" color="accent" className="shrink-0">
                {"#" + info.remark}
              </Chip>
            ) : null}
            <span className="truncate text-[13.5px] font-medium">
              {info.title || "会话 " + info.session_id.slice(0, 12)}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {info.turn_active && (
              <Button size="sm" variant="danger-soft" onPress={() => store.stop()}>
                <IconStop size={12} /> 停止
              </Button>
            )}
            {(info.backend === "codebuddy" || info.backend === "codebuddy-tui") && (
              <Button
                isIconOnly
                size="sm"
                variant={info.backend === "codebuddy-tui" ? "secondary" : "ghost"}
                aria-label="切换终端模式"
                className="text-muted"
                onPress={() => store.switchBackend(
                  info.session_id,
                  info.backend === "codebuddy-tui" ? "codebuddy" : "codebuddy-tui",
                )}
              >
                <IconTerminal size={15} />
              </Button>
            )}
            {/* Popover 自带 Esc / 点外部关闭与焦点归还；内容走 portal，不挤占顶栏布局 */}
            <Popover isOpen={setOpen} onOpenChange={setSetOpen}>
              <Button
                isIconOnly
                size="sm"
                variant={setOpen ? "secondary" : "ghost"}
                aria-label="会话设置"
                className="text-muted"
              >
                <IconGear size={15} />
              </Button>
              <Popover.Content placement="bottom end" className="w-[min(520px,calc(100vw-24px))]">
                <Popover.Dialog className="flex flex-col gap-3">
                  <div className="truncate text-[11.5px] text-muted">{meta}</div>
                  <div className={"grid gap-3 " + (cb ? "sm:grid-cols-2" : "")}>
                    <NativeSelect fullWidth>
                      <Label className="text-[11px] text-muted">权限模式</Label>
                      <NativeSelect.Trigger
                        title="权限等级"
                        value={info.permission_mode}
                        onChange={(e) => store.setPermission(info.session_id, e.target.value)}
                      >
                        {(PERM_OPTIONS[info.backend] || PERM_OPTIONS.claude).map(([v, l]) => <NativeSelect.Option key={v} value={v}>{l}</NativeSelect.Option>)}
                        <NativeSelect.Indicator />
                      </NativeSelect.Trigger>
                    </NativeSelect>
                    {cb && (
                      <NativeSelect fullWidth>
                        <Label className="text-[11px] text-muted">Agent 模式</Label>
                        <NativeSelect.Trigger
                          title="Agent 模式"
                          value={info.agent_mode || "ptc"}
                          onChange={(e) => store.applyAgent(info.session_id, e.target.value)}
                        >
                          {AGENT_OPTIONS.map(([v, l]) => <NativeSelect.Option key={v} value={v}>{l}</NativeSelect.Option>)}
                          <NativeSelect.Indicator />
                        </NativeSelect.Trigger>
                      </NativeSelect>
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label className="text-[11px] text-muted">模型</Label>
                    <div className="flex min-w-0 items-center gap-1.5">
                      {cb && codebuddyModels.length > 0 ? (
                        <ComboBox
                          className="min-w-0 flex-1 text-[12.5px]"
                          fullWidth
                          allowsCustomValue
                          menuTrigger="input"
                          inputValue={model}
                          onInputChange={setModel}
                          onSelectionChange={(key) => {
                            if (key != null) store.applyModel(info.session_id, "", String(key));
                          }}
                        >
                          <ComboBox.InputGroup className="h-9.5">
                            <Input placeholder="选择或输入模型" />
                            <ComboBox.Trigger />
                          </ComboBox.InputGroup>
                          <ComboBox.Popover>
                            <ListBox>
                              {codebuddyModels.map((m) => (
                                <ListBox.Item key={m} id={m} textValue={m}>{m}<ListBox.ItemIndicator /></ListBox.Item>
                              ))}
                            </ListBox>
                          </ComboBox.Popover>
                        </ComboBox>
                      ) : (
                        <Input
                          className="h-9.5 min-w-0 flex-1 text-[12.5px]"
                          placeholder="模型"
                          title={model || "模型"}
                          value={model}
                          onChange={(e) => setModel(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") store.applyModel(info.session_id, "", model); }}
                        />
                      )}
                      <Button size="sm" variant="secondary" onPress={() => store.applyModel(info.session_id, "", model)}>
                        应用
                      </Button>
                    </div>
                  </div>
                  <div className="text-[11px] leading-relaxed text-muted">
                    权限改动即时下发；选模型即生效：渠道由服务端按模型自动匹配，只影响当前会话。
                  </div>
                </Popover.Dialog>
              </Popover.Content>
            </Popover>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="删除会话"
              className="text-muted hover:text-danger"
              onPress={() => setDelOpen(true)}
            >
              <IconTrash size={15} />
            </Button>
          </div>
        </>
      ) : null}

      <div className="ml-auto flex items-center gap-1.5">
        {inKx ? (
          <Button size="sm" variant="ghost" className="text-muted" onPress={() => store.setView("chat")}>
            <IconWatch size={14} /> 回会话
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" className="text-muted" onPress={() => store.setModal("new")}>
          <IconPlus size={14} /> 新建
        </Button>
      </div>
      </Navbar.Content>
      </Navbar.Header>
      {info && (
        <ConfirmDialog
          open={delOpen}
          onOpenChange={setDelOpen}
          title={"删除会话 " + info.session_id + "？"}
          body="服务端记录一并清除，进行中的轮次会被中断。"
          confirmLabel="删除"
          onConfirm={() => store.dropSession(info.session_id)}
        />
      )}
    </Navbar>
  );
}
