import { PrivacyNoticeLink } from "@/components/PrivacyNoticeLink";
import { useAuth } from "@/_core/hooks/useAuth";
import { AIChatBox, type Message } from "@/components/AIChatBox";
import { CommitteeChoice } from "@/components/CommitteeChoice";
import { StudyProfileEditor } from "@/components/StudyProfileSummary";
import { canEditApplication } from "@shared/applicationWorkflow";
import { Navbar } from "@/components/Navbar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { trpc } from "@/lib/trpc";
import { useLocation, useSearch } from "wouter";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Sparkles, AlertCircle, RefreshCw } from "lucide-react";
import { useT } from "@/contexts/LanguageContext";
import { getLoginUrl } from "@/const";
import { friendlyChatSendError, sendChatApplicationTurn, type ChatSendResult } from "@/lib/chatSend";

import type { SubmissionBlocker } from "@shared/submissionQuality";
import { requirementPath } from "@shared/applicationRequirements";
import { STAGE2_FIELDS, stage2FieldLabel } from "@shared/stage2Fields";
import { stage1FieldLabel } from "@shared/stage1Fields";
import { useQueryClient } from "@tanstack/react-query";

function introMessage(isAr: boolean): Message {
  return {
    role: "assistant",
    content: isAr
      ? "لنبدأ بعنوان الدراسة وهدفها. يمكنك أيضاً لصق ملخّص البروتوكول دون أي بيانات تعريفية. سأرتّب الإجابات في مسودتك وأطلب توضيح ما ينقص."
      : "Start with your study title and objective, or paste a short protocol summary without identifying details. I’ll organize your answers in the draft and ask about gaps.",
  };
}

const isProtocolField = (key: string) => STAGE2_FIELDS.some(field => field.key === key);
function labelFor(key: string, isAr: boolean) {
  if (key === "studyProfile") return isAr ? "تفاصيل الدراسة ومواقعها" : "Study details and sites";
  if (isProtocolField(key)) return stage2FieldLabel(key, isAr);
  return stage1FieldLabel(key === "questionnaire_file" ? "questionnaireFileUrl"
    : key === "retrospective_data_source" ? "retrospectiveDataSource" : key, isAr);
}

export default function ChatApplication() {
  const { user, isAuthenticated, loading } = useAuth();
  const cache = useQueryClient();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const rawAppId = /^\d+$/.test(params.get("id") ?? "") ? Number(params.get("id")) : 0;
  const appId = Number.isSafeInteger(rawAppId) && rawAppId > 0 ? rawAppId : 0;
  const { lang } = useT();
  const isAr = lang === "ar";
  const started = useRef(false);
  const invalidAppId = params.has("id") && !appId;

  const utils = trpc.useUtils();
  const [updated, setUpdated] = useState<string[]>([]);
  const [messages, setMessages] = useState<Message[]>(() => [
    introMessage(isAr),
  ]);
  const [missing, setMissing] = useState<string[] | null>(null);
  const [fixes, setFixes] = useState<SubmissionBlocker[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const fallback = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const pendingUserText = useRef<string | null>(null);
  const hydrated = useRef(false);
  const inFlight = useRef(false);
  const activeAppId = useRef(appId);
  activeAppId.current = appId;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (appId) started.current = false;
    hydrated.current = false;
    pendingUserText.current = null;
    setMessages([introMessage(isAr)]);
    setMissing(null);
    setFixes([]);
    setUpdated([]);
    setLastError(null);
    setManual(false);
  }, [appId]);
  useEffect(() => {
    if (lastError) fallback.current?.scrollIntoView({ block: "center" });
  }, [lastError]);

  const history = trpc.chatApplication.history.useQuery(
    { applicationId: appId },
    { enabled: isAuthenticated && appId > 0, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0 },
  );
  // Site and investigator data stay in the private form, outside the chat payload.
  const study = trpc.application.getById.useQuery(
    { id: appId },
    { enabled: isAuthenticated && appId > 0 && !!history.data?.editable && !history.isError,
      gcTime: 0, retry: false, refetchOnMount: "always" }
  );

  useEffect(() => {
    if (hydrated.current || !history.data) return;
    if (history.data.messages.length > 0) {
      setMessages(history.data.messages);
    }
    setMissing(history.data.missing);
    setFixes(history.data.fixes);
    hydrated.current = true;
  }, [history.data]);

  const createApp = trpc.application.create.useMutation({
    onSuccess: data => {
      if (!mounted.current || activeAppId.current) return;
      setLocation(`/chat-apply?id=${data.id}`, { replace: true });
    },
    onError: e => {
      if (e.data?.code === "TOO_MANY_REQUESTS") {
        setLastError(isAr ? "بلغت حد المسودات المفتوحة. افتح طلباً موجوداً من لوحة التحكم." : "Open draft limit reached. Resume an existing application from the dashboard.");
      }
    },
  });

  useEffect(() => {
    if (loading || !isAuthenticated || appId || invalidAppId || started.current) return;
    started.current = true;
    createApp.mutate({ intakeChannel: "chatbot" });
  }, [loading, isAuthenticated, appId, invalidAppId, createApp]);

  const chat = trpc.chatApplication.sendMessage.useMutation();

  const applyReply = (data: ChatSendResult) => {
    setLastError(null);
    pendingUserText.current = null;
    setMessages(prev => [
      ...(data.withheld ? prev.slice(0, -1) : prev),
      { role: "assistant", content: data.reply },
    ]);
    setMissing(data.missing);
    setFixes(data.fixes ?? []);
    if (data.updatesApplied.length > 0) {
      setUpdated(data.updatesApplied);
      // Never initialize the editor from an earlier cached copy after a chat edit.
      utils.application.getById.reset({ id: appId });
      utils.application.getSubmissionReadiness.reset({ id: appId });
      void utils.application.myApplications.invalidate();
    }
  };

  const dispatchTurn = async (payload: {
    applicationId: number;
    messages: { role: "user" | "assistant"; content: string }[];
    lang: "ar" | "en";
  }) => {
    if (inFlight.current || editingProfile) return;
    inFlight.current = true;
    setSending(true);
    setLastError(null);
    setManual(false);
    try {
      const data = await sendChatApplicationTurn(payload, () => chat.mutateAsync(payload));
      if (!mounted.current || activeAppId.current !== payload.applicationId) return;
      applyReply(data);
    } catch (error) {
      if (!mounted.current || activeAppId.current !== payload.applicationId) return;
      const code = (error as { data?: { code?: string } })?.data?.code;
      setManual(code === "SERVICE_UNAVAILABLE" || code === "TOO_MANY_REQUESTS");
      setLastError(friendlyChatSendError(isAr, code));
    } finally {
      inFlight.current = false;
      if (mounted.current) setSending(false);
    }
  };

  const send = (content: string) => {
    if (inFlight.current || editingProfile || !appId || !hydrated.current || history.isError || !content.trim() || content.length > 4000) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next);
    pendingUserText.current = content;
    // The service retrieves its own trusted history. Only send this new answer.
    void dispatchTurn({ applicationId: appId, messages: [{ role: "user", content }], lang });
  };

  const retry = () => {
    const content = pendingUserText.current;
    if (!content || history.isError || history.data?.editable === false) return;
    void dispatchTurn({ applicationId: appId, messages: [{ role: "user", content }], lang });
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    if (typeof window !== "undefined") window.location.href = getLoginUrl();
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p>{isAr ? "يرجى تسجيل الدخول" : "Please sign in"}</p>
      </div>
    );
  }

  if (invalidAppId) return <div className="min-h-screen"><Navbar showBack backTo="/dashboard" /><p role="alert" className="container py-12">{isAr ? "رقم الطلب غير صالح. افتح الطلب من لوحة التحكم." : "Invalid application reference. Open the application from your dashboard."}</p></div>;

  if (!appId) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar showBack backTo="/dashboard" />
        <div className="container py-20 flex flex-col items-center gap-4">
          {createApp.isError || lastError ? (
            <>
              <AlertCircle className="h-8 w-8 text-destructive" />
              <p className="text-muted-foreground text-center max-w-md">
                {lastError ||
                  (isAr
                    ? "تعذر فتح محادثة الطلب. حاول مرة أخرى."
                    : "Could not open the chatbot application. Please try again.")}
              </p>
              <Button
                onClick={() => {
                  started.current = true;
                  setLastError(null);
                  createApp.mutate({ intakeChannel: "chatbot" });
                }}
              >
                <RefreshCw className="h-4 w-4 me-2" />
                {isAr ? "إعادة المحاولة" : "Retry"}
              </Button>
            </>
          ) : (
            <>
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-muted-foreground">
                {isAr
                  ? "جاري فتح محادثة طلب IRB..."
                  : "Opening your chatbot IRB application..."}
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  const editable = history.data?.editable !== false && (!study.data || canEditApplication(study.data));
  const busy = sending || editingProfile;
  const required = new Set(missing);
  const protocolGaps = STAGE2_FIELDS.filter(({ key }) => required.has(key));
  const studyGaps = missing?.filter(key => !isProtocolField(key) && !key.startsWith("declaration_")) ?? [];
  // The declarations are confirmed on the last step, together with submission.
  const nextField = studyGaps[0] || protocolGaps[0]?.key || fixes[0]?.field;
  const nextPath = nextField
    ? requirementPath(appId, nextField, isProtocolField(nextField) ? 2 : 1)
    : `/apply/${appId}/submit`;
  const answered = STAGE2_FIELDS.length - protocolGaps.length;

  return (
    <div className="min-h-screen bg-background">
      <Navbar showBack backTo="/dashboard" />
      <div className="container py-6 max-w-3xl">
        <div className="flex flex-wrap items-center gap-3 justify-between mb-4">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              {isAr ? "طلب IRB عبر المحادثة" : "Chatbot AI Application"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {isAr
                ? `رقم الطلب ${appId}`
                : `Application #${appId}`}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !missing}
            onClick={() => setLocation(editable ? nextPath : `/application/${appId}`)}
          >
            {!editable ? (isAr ? "عرض حالة الطلب" : "View status")
              : nextField ? labelFor(nextField, isAr)
              : import.meta.env.VITE_IRB_INTAKE_MODE === "preparation"
                ? isAr ? "المراجعة والإيصالات" : "Review and receipts"
              : isAr ? "مراجعة الطلب قبل التقديم" : "Review before submitting"}
          </Button>
        </div>

        {missing && editable && (
          <Card className="mb-4">
            <CardContent className="py-3 space-y-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-medium">{isAr ? "إجابات البروتوكول" : "Protocol answers"}</span>
                <span dir="ltr">{answered} / {STAGE2_FIELDS.length}</span>
              </div>
              <Progress aria-label={isAr ? "إجابات البروتوكول" : "Protocol answers"} value={100 * answered / STAGE2_FIELDS.length} className="h-1.5" />
              {protocolGaps.length > 0 && (
                <p className="text-muted-foreground">
                  {isAr ? "تابع الحديث عن " : "Continue with "}
                  {protocolGaps.slice(0, 3).map(field => isAr ? field.ar : field.en).join(isAr ? "، " : ", ")}
                </p>
              )}
              {fixes.length > 0 && (
                <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
                  <p className="font-medium">{isAr ? "أصلح هذا قبل التقديم" : "Fix this before you submit"}</p>
                  <ul className="mt-1 list-disc space-y-1 ps-5">
                    {fixes.map(item => (
                      <li key={item.field}>
                        <button type="button" disabled={busy} className="text-start underline underline-offset-2" onClick={() => setLocation(requirementPath(appId, item.field, item.stage))}>
                          {isAr ? item.messageAr : item.messageEn}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {studyGaps.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {isAr ? "أكمل بيانات الدراسة والباحث في النموذج." : "Complete the study and investigator details in the form."}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setLocation(`/apply/${appId}/stage1#principalInvestigator`)}>
                  {isAr ? "بيانات الباحث الرئيس والمؤسسة" : "PI and institution details"}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setLocation(`/apply/${appId}/stage2`)}>
                  {isAr ? "تعديل البروتوكول" : "Edit protocol"}
                </Button>
              </div>
              {updated.length > 0 && (
                <div role="status" className="border-t pt-2">
                  <p className="font-medium">{isAr ? "راجع آخر التعديلات المحفوظة" : "Check the latest saved changes"}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
                    {updated.map(key => (
                      <button key={key} disabled={busy} className="text-primary underline" onClick={() => setLocation(requirementPath(appId, key, isProtocolField(key) ? 2 : 1))}>
                        {labelFor(key, isAr)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {editable && !history.isError && !study.isError && study.isFetchedAfterMount &&
          study.data && study.data.applicantId === user?.id && (
          <div className="mb-4">
            <CommitteeChoice applicationId={appId} value={study.data.institutionId} disabled={busy} />
            <StudyProfileEditor
              key={appId}
              appId={appId}
              json={study.data.studyProfileJson}
              piInstitution={study.data.piInstitution}
              ar={isAr}
              disabled={sending || study.isFetching}
              onEditingChange={setEditingProfile}
              onSaved={() => {
                const fresh = utils.chatApplication.history.getData({ applicationId: appId });
                if (fresh) { setMissing(fresh.missing); setFixes(fresh.fixes); }
              }}
            />
          </div>
        )}
        {editable && study.isError && (
          <Button type="button" variant="outline" className="mb-4" onClick={() => void study.refetch()}>
            {isAr ? "إعادة تحميل تفاصيل الدراسة" : "Reload study details"}
          </Button>
        )}

        {!editable && <p role="status">{isAr ? "المحادثة للقراءة فقط بعد التقديم." : "This conversation is read-only after submission."}</p>}

        {lastError && (
          <Card ref={fallback} className="mb-4 border-amber-500/40 bg-amber-500/5">
            <CardContent className="py-3 space-y-3 text-sm">
              <p role="alert">{lastError}</p>
              {manual && editable && (
                <>
                  <p className="font-medium">
                    {isAr ? "تابع يدوياً في المسودة نفسها دون ذكاء اصطناعي" : "Continue in the same draft without AI"}
                  </p>
                  {protocolGaps[0] && (
                    <p>
                      {isAr ? protocolGaps[0].helpAr : protocolGaps[0].helpEn}
                      {" "}
                      {isAr ? "ستظهر رسالتك الأخيرة للمراجعة قبل استخدامها." : "You can review your last message before using it."}
                    </p>
                  )}
                  <Button size="sm" disabled={busy} className="whitespace-normal h-auto" onClick={() => {
                    const gap = protocolGaps[0];
                    if (gap && pendingUserText.current && user) {
                      // Private temporary handoff. Never put an answer in the URL or browser history.
                      cache.setQueryData(["manual-chat-answer", user.id, appId], pendingUserText.current);
                    }
                    setLocation(gap ? requirementPath(appId, gap.key, 2) : nextPath);
                  }}>
                    {protocolGaps[0] ? (isAr ? `أكمل «${protocolGaps[0].ar}»` : `Complete ${protocolGaps[0].en.toLowerCase()}`)
                      : isAr ? "الانتقال إلى النموذج" : "Continue in the form"}
                  </Button>
                </>
              )}
              <Button size="sm" variant="outline" className="ms-2" onClick={retry} disabled={busy}>
                <RefreshCw className="h-3.5 w-3.5 me-1" />
                {isAr ? "إعادة" : "Retry"}
              </Button>
            </CardContent>
          </Card>
        )}

        {sending && (
          <p className="text-xs text-muted-foreground mb-2 flex items-center gap-2">
            <Loader2 className="h-3 w-3 animate-spin" />
            {isAr ? "المساعد يراجع إجابتك..." : "Assistant is reviewing your answer..."}
          </p>
        )}

        <p className="mb-4 rounded-lg border bg-muted/30 p-3 text-sm">
          {isAr
            ? "قد يعالج مزوّد ذكاء اصطناعي خارجي رسائلك ومعلومات من مسودتك خارج السعودية. استخدم معلومات غير سرية عن البروتوكول فقط. لا تُدخل بيانات شخصية أو سجلات طبية أو كلمات مرور أو مفاتيح API. راجع أي تعديلات يجريها المساعد قبل التقديم. يمكنك استخدام النموذج اليدوي بدلاً من المحادثة."
            : "An external AI provider may process your messages and draft details outside Saudi Arabia. Use only non-confidential protocol information. Leave out personal data, medical records, passwords and API keys. Review any edits the assistant makes before submitting. You can use the manual form instead."}{" "}
          <PrivacyNoticeLink />
        </p>
        {history.isError && <div role="alert" className="mb-4 rounded-lg border p-3"><p>{isAr ? "تعذر تحميل سجل الطلب. أعد المحاولة قبل إرسال معلومات جديدة." : "The application history could not be loaded. Retry before sending more information."}</p><Button variant="outline" onClick={() => history.refetch()}>{isAr ? "إعادة التحميل" : "Reload history"}</Button></div>}
        <AIChatBox
          key={appId}
          messages={messages}
          readOnly={!editable || editingProfile}
          isLoading={sending || history.isLoading || history.isError || !hydrated.current}
          onSendMessage={send}
          placeholder={
            isAr ? "اكتب إجابتك هنا..." : "Type your answer here..."
          }
          height={520}
        />
      </div>
    </div>
  );
}
