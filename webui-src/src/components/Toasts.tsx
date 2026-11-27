// Toasts.tsx —— 右下角通知
import { useStore } from "../store";

export default function Toasts() {
  const st = useStore();
  if (!st.toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex max-w-[min(400px,calc(100vw-32px))] flex-col gap-2">
      {st.toasts.map((t) => (
        <div
          key={t.id}
          className={
            "cws-rise pointer-events-auto rounded-xl bg-foreground px-3.5 py-2.5 text-[12.5px] leading-relaxed text-background shadow-overlay [word-break:break-word] border-l-2 "
            + (t.kind === "ok" ? "border-success" : t.kind === "err" ? "border-danger" : "border-transparent")
          }
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
