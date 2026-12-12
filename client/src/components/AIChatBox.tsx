import { useT } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type Message = { role: "user" | "assistant" | "system"; content: string };

export function AIChatBox({
  messages,
  isLoading,
  onSendMessage,
  placeholder,
  readOnly,
  height = 480,
}: {
  messages: Message[];
  isLoading?: boolean;
  onSendMessage: (content: string) => void;
  placeholder?: string;
  readOnly?: boolean;
  height?: number;
}) {
  const { lang } = useT();
  const isAr = lang === "ar";
  const [text, setText] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const log = logRef.current;
    // Keep scrolling inside the transcript so the entire page never jumps on load.
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, isLoading]);

  const send = () => {
    const next = text.trim();
    if (!next || isLoading || readOnly) return;
    setText("");
    onSendMessage(next);
  };

  return (
    <div className="rounded-xl border bg-card flex flex-col overflow-hidden max-h-[68dvh]" style={{ height }}>
      <div ref={logRef} role="log" aria-live="polite" aria-relevant="additions" aria-label={isAr ? "محادثة الطلب" : "Application conversation"} className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((m, i) => (
          <div
            key={`${m.role}-${i}`}
            dir="auto"
            className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words ${
              m.role === "user"
                ? "ms-auto bg-forest-900 text-cream-50"
                : "me-auto bg-muted text-foreground"
            }`}
          >
            {m.content}
          </div>
        ))}
        {isLoading && (
          <div className="me-auto text-xs text-muted-foreground flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          </div>
        )}
      </div>
      {!readOnly && <form
        className="border-t p-3 flex gap-2 items-center"
        onSubmit={e => {
          e.preventDefault();
          send();
        }}
      >
        <div className="flex-1 min-w-0">
        <Textarea
          aria-label={isAr ? "رسالتك إلى مساعد الطلبات" : "Message to the application assistant"}
          maxLength={4000}
          rows={2}
          autoComplete="off"
          className="max-h-36 resize-none"
          dir="auto"
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          placeholder={placeholder}
          disabled={isLoading}
        />
        <div className="flex flex-wrap gap-1 justify-between text-xs text-muted-foreground mt-1">
          <span>{isAr ? "Shift + Enter لسطر جديد" : "Shift + Enter for a new line"}</span>
          <span dir="ltr">{text.length} / 4000</span>
        </div>
        </div>
        <Button type="submit" size="icon" disabled={isLoading || !text.trim()} aria-label={isAr ? "إرسال" : "Send"}>
          <Send className="h-4 w-4" />
        </Button>
      </form>}
    </div>
  );
}
