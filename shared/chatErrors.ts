/** Client + test helpers for chatbot send failures. Never surface raw tRPC paths. */

export function isMissingChatProcedure(message: string): boolean {
  const text = String(message ?? "");
  return (
    /no procedure found/i.test(text) ||
    /procedure not found/i.test(text) ||
    /chatApplication\.sendMessage/i.test(text) && /not found|404/i.test(text)
  );
}

export function friendlyChatSendError(isAr: boolean, code?: string): string {
  if (code === "TOO_MANY_REQUESTS") return isAr
    ? "بلغت حد المحادثة أو استخدام الذكاء الاصطناعي. واصل العمل في النموذج أو أعد المحاولة لاحقاً."
    : "A chat or AI usage limit was reached. Continue in the form or try again later.";
  if (code === "CONFLICT") return isAr
    ? "تغيّرت المسودة. راجع أحدث المعلومات في النموذج قبل إعادة المحاولة."
    : "The draft changed. Review the latest saved details in the form before retrying.";
  if (code === "SERVICE_UNAVAILABLE") return isAr
    ? "المساعد غير متاح مؤقتاً. يمكنك إكمال الطلب في النموذج أو إعادة المحاولة لاحقاً."
    : "The assistant is temporarily unavailable. Continue in the form or try again later.";
  return isAr
    ? "تعذر تأكيد إرسال الرسالة. تحقّق من اتصالك ومن الحقول المحفوظة قبل إعادة المحاولة."
    : "Could not send that message or confirm delivery. Check your connection and the saved fields before retrying.";
}
