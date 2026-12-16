export type GuidelineSection = {
  titleEn: string;
  titleAr: string;
  bodyEn: string[];
  bodyAr: string[];
};

export type GuidelineDoc = {
  slug: string;
  titleEn: string;
  titleAr: string;
  descEn: string;
  descAr: string;
  sections: GuidelineSection[];
};

export const GUIDELINE_DOCS: GuidelineDoc[] = [
  {
    slug: "how-to-get-irb-approval-saudi-arabia",
    titleEn: "How to Get IRB Approval in Saudi Arabia: Step by Step",
    titleAr: "كيف تحصل على موافقة لجنة أخلاقيات البحث (IRB) في السعودية: خطوة بخطوة",
    descEn: "A practical, step-by-step guide to preparing and submitting a research ethics application in Saudi Arabia, from protocol to decision.",
    descAr: "دليل عملي خطوة بخطوة لإعداد طلب أخلاقيات البحث وتقديمه في السعودية، من البروتوكول حتى القرار.",
    sections: [
      {
        titleEn: "Short answer",
        titleAr: "الإجابة المختصرة",
        bodyEn: [
          "Research involving people, their identifiable data or their biological samples in Saudi Arabia needs review by an institutional research ethics committee (IRB) registered under the National Committee of BioEthics (NCBE) before it starts, as required by the Law of Ethics of Research on Living Creatures and its Implementing Regulations.",
          "Use this platform to prepare a non-confidential draft and check for gaps. Confirm the formal submission route and review timeline with your institution.",
        ],
        bodyAr: [
          "تحتاج البحوث التي تشمل أشخاصاً أو بياناتهم القابلة للتعريف أو عيناتهم الحيوية في السعودية إلى مراجعة لجنة أخلاقيات بحث مؤسسية (IRB) مسجلة لدى اللجنة الوطنية للأخلاقيات الحيوية قبل البدء، وفق نظام أخلاقيات البحث على المخلوقات الحية ولائحته التنفيذية.",
          "استخدم المنصة لإعداد مسودة غير سرية والتحقق من النواقص. تأكّد من طريقة التقديم الرسمي ومدة المراجعة لدى مؤسستك.",
        ],
      },
      {
        titleEn: "Step 1 — Prepare before you start",
        titleAr: "الخطوة 1 — استعد قبل البدء",
        bodyEn: [
          "Have your research question, study design, target population, sample size justification, consent approach and data protection plan ready.",
          "Complete research ethics training accepted by your institution and retain the certificate as evidence.",
          "Confirm who the principal investigator is, their institution and department, the funding source and the expected duration.",
        ],
        bodyAr: [
          "جهّز سؤال البحث وتصميم الدراسة والفئة المستهدفة ومبررات حجم العينة وطريقة الحصول على الموافقة وخطة حماية البيانات.",
          "أكمل تدريباً في أخلاقيات البحث تقبله مؤسستك واحتفظ بالشهادة لإثبات إتمامه.",
          "حدّد الباحث الرئيس ومؤسسته وقسمه ومصدر التمويل والمدة المتوقعة.",
        ],
      },
      {
        titleEn: "Step 2 — Declarations and study classification",
        titleAr: "الخطوة 2 — الإقرارات وتصنيف الدراسة",
        bodyEn: [
          "Confirm the accuracy, training, consent and policy declarations.",
          "Choose the study type and review the preliminary category shown. The responsible committee determines the final review pathway.",
        ],
        bodyAr: [
          "أكّد إقرارات صحة المعلومات والتدريب والموافقة والسياسة.",
          "اختر نوع الدراسة وراجع الفئة الأولية المعروضة. تحدد اللجنة المختصة مسار المراجعة النهائي.",
        ],
      },
      {
        titleEn: "Step 3 — Write the protocol (or use the chat assistant)",
        titleAr: "الخطوة 3 — اكتب البروتوكول (أو استخدم المساعد بالمحادثة)",
        bodyEn: [
          "Complete twelve protocol sections: objectives, methodology, sample size, target population, inclusion and exclusion criteria, data collection, informed consent, risks, benefits, confidentiality and conflict of interest.",
          "The chat assistant asks one question at a time. Check its suggestions against your protocol. AI can make mistakes and cannot approve research.",
        ],
        bodyAr: [
          "أكمل اثني عشر قسماً في البروتوكول: الأهداف والمنهجية وحجم العينة والفئة المستهدفة ومعايير الإدراج والاستبعاد وجمع البيانات والموافقة المستنيرة والمخاطر والفوائد والسرية وتعارض المصالح.",
          "يطرح مساعد المحادثة سؤالاً واحداً في كل مرة. طابق اقتراحاته مع بروتوكولك. قد يخطئ الذكاء الاصطناعي ولا يملك صلاحية الموافقة على البحث.",
        ],
      },
      {
        titleEn: "Step 4 — Check quality, then submit",
        titleAr: "الخطوة 4 — تحقّق من الجودة ثم قدّم",
        bodyEn: [
          "Before submitting, the platform shows which required items are missing and gives instant quality tips on the points committees most often return applications for: a clear primary objective, a justified sample size, complete consent, safeguards for vulnerable groups, a PDPL-aligned data protection plan and risks with mitigation.",
          "Use the channel your institution designates. To submit here, review the saved version and consent to automatic AI screening of its protocol text. An external provider may process it outside Saudi Arabia. You can save a draft without submitting.",
        ],
        bodyAr: [
          "قبل التقديم تعرض المنصة العناصر المطلوبة الناقصة، وتقدّم نصائح جودة فورية في أكثر النقاط التي تعيد اللجان الطلبات بسببها: هدف رئيس واضح، وحجم عينة مبرر، وموافقة مكتملة، وضمانات للفئات المستضعفة، وخطة حماية بيانات متوافقة مع نظام حماية البيانات الشخصية، ومخاطر مع إجراءات تخفيفها.",
          "استخدم القناة التي تحددها مؤسستك. للتقديم هنا، راجع النسخة المحفوظة ووافق على فحص نص بروتوكولها آلياً بالذكاء الاصطناعي. قد يعالج مزوّد خارجي النص خارج السعودية. يمكنك حفظ المسودة دون تقديمها.",
        ],
      },
      {
        titleEn: "Step 5 — Review and decision",
        titleAr: "الخطوة 5 — المراجعة والقرار",
        bodyEn: [
          "Automatic checks start on submission. A formal application may wait for an appointed reviewer. The responsible committee may request changes or additional information. A draft, receipt or automated check cannot authorize research.",
          "Wait for documented committee approval and required site permissions before starting research. Where issuance is enabled, the approval certificate is generated automatically after the committee’s authorized signatory records approval. Check its current status on the Verify page.",
        ],
        bodyAr: [
          "تبدأ الفحوص الآلية عند التقديم. قد ينتظر الطلب الرسمي تعيين مراجع. وقد تطلب اللجنة المختصة تعديلات أو معلومات إضافية. لا تمنح المسودة أو الإيصال أو الفحوص الآلية إذناً بإجراء البحث.",
          "انتظر موافقة اللجنة الموثّقة وأذونات مواقع الدراسة المطلوبة قبل بدء البحث. عند تفعيل إصدار الشهادات، تُنشأ شهادة الموافقة تلقائياً بعد أن يوثّق المفوّض بالتوقيع عن اللجنة قرار الموافقة. راجع حالتها الحالية في صفحة التحقق.",
        ],
      },
    ],
  },
  {
    slug: "irb-application-checklist",
    titleEn: "IRB Application Checklist for Researchers in Saudi Arabia",
    titleAr: "قائمة التحقق لطلب أخلاقيات البحث للباحثين في السعودية",
    descEn: "What a complete, high-quality research ethics application contains — the items committees check first.",
    descAr: "ما يتضمنه طلب أخلاقيات بحث مكتمل وعالي الجودة — العناصر التي تتحقق منها اللجان أولاً.",
    sections: [
      {
        titleEn: "Study essentials",
        titleAr: "أساسيات الدراسة",
        bodyEn: [
          "A specific title that names the design, population and setting.",
          "One primary objective with how it will be measured, plus any secondary objectives.",
          "The study design, setting, procedures, timeline and analysis plan.",
          "A sample size with its justification: power or precision calculation, qualitative saturation, or a defined census of all eligible records.",
        ],
        bodyAr: [
          "عنوان محدد يذكر التصميم والفئة والمكان.",
          "هدف رئيس واحد مع طريقة قياسه، إضافة إلى الأهداف الثانوية.",
          "تصميم الدراسة ومكانها وإجراءاتها وجدولها الزمني وخطة التحليل.",
          "حجم العينة مع مبرراته: حساب القوة أو الدقة، أو التشبع في البحث النوعي، أو حصر شامل لجميع السجلات المؤهلة.",
        ],
      },
      {
        titleEn: "Participants and consent",
        titleAr: "المشاركون والموافقة",
        bodyEn: [
          "Concrete inclusion and exclusion criteria (age range, condition, setting, time window).",
          "A consent process covering voluntary participation, the right to withdraw without penalty, risks, confidentiality, who obtains consent and a contact for questions — in Arabic and English where participants need it.",
          "For retrospective research, explain how records could be linked to individuals and whether any individual results are public. If you seek a consent waiver, explain the legal basis and wait for the local committee’s written determination.",
          "Extra safeguards for children (guardian consent and child assent), students and employees (protection from pressure), and other vulnerable groups.",
        ],
        bodyAr: [
          "معايير إدراج واستبعاد محددة (الفئة العمرية، الحالة، المكان، الفترة الزمنية).",
          "عملية موافقة تغطي طوعية المشاركة وحق الانسحاب دون عقوبة والمخاطر والسرية ومن يحصل على الموافقة وجهة التواصل، بالعربية والإنجليزية حسب حاجة المشاركين.",
          "للبحوث بأثر رجعي، وضّح إمكانية ربط السجلات بالأفراد وما إذا كانت النتائج الفردية متاحة للعموم. إذا طلبت الإعفاء من الموافقة، فوضّح السند النظامي وانتظر قرار اللجنة المحلية المكتوب.",
          "ضمانات إضافية للأطفال (موافقة ولي الأمر وموافقة الطفل)، والطلاب والموظفين (الحماية من الضغط)، وغيرهم من الفئات المستضعفة.",
        ],
      },
      {
        titleEn: "Data, risk and integrity",
        titleAr: "البيانات والمخاطر والنزاهة",
        bodyEn: [
          "A data protection plan aligned with the Personal Data Protection Law: de-identification or coding, who can access the data and how it is secured, the retention period and disposal, and any transfer outside Saudi Arabia.",
          "Realistic risks (including privacy and psychological risks) with a specific mitigation for each, and realistic benefits.",
          "A conflict of interest statement — or a clear statement that there is none.",
          "For clinical trials: trial registration plans (for example the Saudi Clinical Trials Registry) and any Saudi Food and Drug Authority (SFDA) authorization needed for drugs or devices.",
          "No unresolved placeholders such as TBD, [MISSING] or [ASSUMPTION] left in the final text.",
        ],
        bodyAr: [
          "خطة لحماية البيانات متوافقة مع نظام حماية البيانات الشخصية: إخفاء الهوية أو الترميز، ومن يصل إلى البيانات وكيف تُؤمَّن، ومدة الاحتفاظ وطريقة الإتلاف، وأي نقل خارج المملكة.",
          "مخاطر واقعية (بما فيها الخصوصية والمخاطر النفسية) مع إجراء تخفيف محدد لكل منها، وفوائد واقعية.",
          "إفصاح عن تعارض المصالح، أو تصريح واضح بعدم وجوده.",
          "للتجارب السريرية: خطة تسجيل التجربة (مثل السجل السعودي للتجارب السريرية) وأي موافقة لازمة من الهيئة العامة للغذاء والدواء للأدوية أو الأجهزة.",
          "لا توجد عناصر ناقصة معلّمة مثل «يُحدد لاحقاً» أو [MISSING] أو [ASSUMPTION] في النص النهائي.",
        ],
      },
    ],
  },
  {
    slug: "exempt-expedited-full-board-review",
    titleEn: "Exempt, Expedited or Full Board Review: Which One Applies?",
    titleAr: "المراجعة المعفاة أو المسرّعة أو الكاملة: أيها ينطبق على دراستك؟",
    descEn: "How research ethics committees decide the level of review, with common examples. The committee confirms the category for each study.",
    descAr: "كيف تحدد لجان أخلاقيات البحث مستوى المراجعة، مع أمثلة شائعة. تؤكد اللجنة الفئة لكل دراسة.",
    sections: [
      {
        titleEn: "The short version",
        titleAr: "باختصار",
        bodyEn: [
          "A local committee considers the design, risks, participants and use of identifiable information. A minimal-risk study may qualify for expedited review. Never assume your own study is exempt.",
          "Only the committee can confirm which pathway applies. A category shown in the application cannot authorize research.",
        ],
        bodyAr: [
          "تنظر اللجنة المحلية في تصميم الدراسة ومخاطرها والمشاركين فيها واستخدام البيانات التي تكشف الهوية. قد تتأهل الدراسة ذات المخاطر الدنيا للتقييم المعجّل. لا تفترض إعفاء دراستك من تلقاء نفسك.",
          "اللجنة وحدها تحدد المسار المنطبق. لا تتيح الفئة المعروضة في الطلب بدء البحث.",
        ],
      },
      {
        titleEn: "Common examples",
        titleAr: "أمثلة شائعة",
        bodyEn: [
          "Ask the local committee about anonymous surveys, existing records or public data. Explain whether anyone can link the information to a participant.",
          "The Saudi framework permits expedited assessment for qualifying studies, including some non-invasive measurements. A study adding a new drug, new device or invasive procedure cannot use this pathway.",
          "The chair or designated committee members may approve an eligible study through expedited review. They must refer a proposed rejection to the local committee. An automated check cannot make either decision.",
        ],
        bodyAr: [
          "استشر اللجنة المحلية بشأن الاستبانات المجهولة والسجلات الموجودة والبيانات المتاحة للعموم. وضّح مدى إمكانية ربط المعلومات بمشارك بعينه.",
          "تجيز اللائحة السعودية التقييم المعجّل للدراسات المستوفية للشروط، ومنها بعض القياسات غير الباضعة. لا يسري هذا المسار على دراسة تتضمن إضافة دواء جديد أو جهاز جديد أو إجراء باضع أو تداخلي.",
          "يجوز لرئيس اللجنة أو من يختاره من أعضائها الموافقة على دراسة مؤهلة بالتقييم المعجّل. ويجب إحالة أي مقترح بالرفض إلى اللجنة المحلية للبت فيه. لا يملك الفحص الآلي صلاحية إصدار أي من القرارين.",
        ],
      },
      {
        titleEn: "How this platform handles it",
        titleAr: "كيف تتعامل المنصة مع ذلك",
        bodyEn: [
          "Automated checks can flag potential concerns. The responsible committee determines which review pathway applies.",
        ],
        bodyAr: [
          "قد يكشف الفحص الآلي ملاحظات محتملة. تحدد اللجنة المختصة مسار المراجعة المناسب.",
        ],
      },
    ],
  },
  {
    slug: "nbce-ethical-guidelines",
    titleEn: "NCBE Ethical Guidelines for Research",
    titleAr: "الإرشادات الأخلاقية للجنة الوطنية للأخلاقيات الحيوية",
    descEn: "Core principles for ethical human-subjects research in Saudi Arabia.",
    descAr: "المبادئ الأساسية للبحث الأخلاقي على البشر في المملكة العربية السعودية.",
    sections: [
      {
        titleEn: "Scope and Authority",
        titleAr: "النطاق والسلطة",
        bodyEn: [
          "The National Committee of BioEthics (NCBE) of Saudi Arabia establishes the national framework for ethical review of research involving humans, their data, or biological materials.",
          "All institutions conducting research in the Kingdom must ensure IRB review aligns with NCBE regulations before research begins.",
        ],
        bodyAr: [
          "تضع اللجنة الوطنية للأخلاقيات الحيوية في المملكة العربية السعودية (NCBE) الإطار الوطني للمراجعة الأخلاقية للبحوث التي تشمل البشر أو بياناتهم أو موادهم البيولوجية.",
          "يجب على جميع المؤسسات التي تجري بحوثاً في المملكة ضمان توافق مراجعة IRB مع لوائح NCBE قبل بدء البحث.",
        ],
      },
      {
        titleEn: "Core Ethical Principles",
        titleAr: "المبادئ الأخلاقية الأساسية",
        bodyEn: [
          "Respect for persons: voluntary participation, adequate information, and capacity to consent.",
          "Beneficence: maximize anticipated benefits and minimize foreseeable harms.",
          "Justice: equitable selection of subjects and fair distribution of research burdens and benefits.",
          "Scientific validity: research must be methodologically sound before ethical approval is meaningful.",
        ],
        bodyAr: [
          "احترام الأشخاص: المشاركة الطوعية، وتوفير معلومات كافية، والقدرة على الموافقة.",
          "الإحسان: تعظيم المنافع المتوقعة وتقليل الأضرار المحتملة إلى أدنى حد.",
          "العدالة: اختيار عادل للمشاركين وتوزيع عادل لأعباء وفوائد البحث.",
          "الصلاحية العلمية: يجب أن يكون البحث سليماً منهجياً قبل أن تكون الموافقة الأخلاقية ذات معنى.",
        ],
      },
      {
        titleEn: "Informed Consent",
        titleAr: "الموافقة المستنيرة",
        bodyEn: [
          "Obtain and document informed consent unless a lawful exception is approved by the local committee. Permission to omit written documentation does not by itself waive consent.",
          "Information must be presented in language understandable to participants, including purpose, procedures, risks, benefits, alternatives, confidentiality, and right to withdraw without penalty.",
          "Vulnerable populations require additional safeguards, including assent procedures for minors and proxy consent where appropriate.",
        ],
        bodyAr: [
          "احصل على الموافقة بعد التبصير ووثّقها ما لم تُقرّ اللجنة المحلية استثناءً يجيزه النظام. الإعفاء من التوثيق وحده لا يُسقط شرط الحصول على الموافقة.",
          "يجب تقديم المعلومات بلغة مفهومة للمشاركين، بما في ذلك الغرض والإجراءات والمخاطر والفوائد والبدائل والسرية وحق الانسحاب دون عقوبة.",
          "تتطلب الفئات الأكثر عرضة للخطر ضمانات إضافية، بما في ذلك إجراءات موافقة القاصرين والموافقة بالإنابة حيثما يقتضي الأمر.",
        ],
      },
      {
        titleEn: "Privacy and Data Protection",
        titleAr: "الخصوصية وحماية البيانات",
        bodyEn: [
          "Researchers must comply with Saudi Personal Data Protection Law (PDPL) and institutional policies.",
          "Data should be collected only for stated research purposes, stored securely, and de-identified where feasible.",
          "Cross-border data transfer requires appropriate legal basis and IRB approval.",
        ],
        bodyAr: [
          "يجب على الباحثين الامتثال لنظام حماية البيانات الشخصية السعودي (PDPL) وسياسات المؤسسة.",
          "يجب جمع البيانات فقط للأغراض البحثية المعلنة، وتخزينها بشكل آمن، وإزالة الهوية حيثما أمكن.",
          "يتطلب نقل البيانات عبر الحدود أساساً قانونياً مناسباً وموافقة IRB.",
        ],
      },
      {
        titleEn: "Risk–Benefit Assessment",
        titleAr: "تقييم المخاطر والفوائد",
        bodyEn: [
          "Applications must describe foreseeable risks, mitigation strategies, and expected benefits to participants and society.",
          "Research with greater than minimal risk requires full board review unless expedited criteria are met.",
          "Monitoring plans should be included for studies with ongoing safety concerns.",
        ],
        bodyAr: [
          "يجب أن تصف الطلبات المخاطر المتوقعة واستراتيجيات التخفيف والفوائد المتوقعة للمشاركين والمجتمع.",
          "يتطلب البحث الذي يتجاوز الحد الأدنى من المخاطر مراجعة كاملة للجنة ما لم تتحقق معايير المراجعة المسرّعة.",
          "يجب تضمين خطط المراقبة للدراسات ذات المخاطر المستمرة.",
        ],
      },
    ],
  },
  {
    slug: "declaration-of-helsinki",
    titleEn: "Declaration of Helsinki",
    titleAr: "إعلان هلسنكي",
    descEn: "World Medical Association ethical principles for medical research involving human subjects.",
    descAr: "المبادئ الأخلاقية للجمعية الطبية العالمية للبحوث الطبية على البشر.",
    sections: [
      {
        titleEn: "General Principles",
        titleAr: "المبادئ العامة",
        bodyEn: [
          "The Declaration of Helsinki provides ethical principles for medical research involving human subjects, including research on identifiable human material and data.",
          "The physician's duty is to promote and safeguard the health, well-being, and rights of patients, including those involved in medical research.",
          "Medical research must conform to generally accepted scientific principles, be based on thorough knowledge of the literature, and be conducted by scientifically qualified persons.",
        ],
        bodyAr: [
          "يقدم إعلان هلسنكي المبادئ الأخلاقية للبحوث الطبية التي تشمل البشر، بما في ذلك البحث على المواد والبيانات البشرية القابلة للتحديد.",
          "واجب الطبيب هو تعزيز وحماية صحة المرضى ورفاهيتهم وحقوقهم، بما في ذلك المشاركون في البحث الطبي.",
          "يجب أن يتوافق البحث الطبي مع المبادئ العلمية المقبولة عموماً، وأن يستند إلى معرفة شاملة بالأدبيات، وأن يُجرى بواسطة أشخاص مؤهلين علمياً.",
        ],
      },
      {
        titleEn: "Risks, Burdens, and Benefits",
        titleAr: "المخاطر والأعباء والفوائد",
        bodyEn: [
          "Appropriate research must be conducted to assess risks, burdens, and benefits.",
          "Physicians may not participate in research unless they are confident that risks have been adequately assessed and can be satisfactorily managed.",
          "The welfare of research participants takes precedence over the interests of science and society.",
        ],
        bodyAr: [
          "يجب إجراء بحث مناسب لتقييم المخاطر والأعباء والفوائد.",
          "لا يجوز للأطباء المشاركة في البحث ما لم يكونوا واثقين من أن المخاطر قد قُيّمت بشكل كافٍ ويمكن إدارتها بشكل مرضٍ.",
          "تتقدم رفاهية المشاركين في البحث على مصالح العلم والمجتمع.",
        ],
      },
      {
        titleEn: "Informed Consent",
        titleAr: "الموافقة المستنيرة",
        bodyEn: [
          "Participation in medical research must be voluntary and based on informed consent.",
          "Each potential subject must be adequately informed of aims, methods, sources of funding, conflicts of interest, institutional affiliations, anticipated benefits and risks, discomfort, and right to refuse or withdraw.",
          "Written informed consent should be obtained unless a waiver is justified and approved by an ethics committee.",
        ],
        bodyAr: [
          "يجب أن تكون المشاركة في البحث الطبي طوعية وتستند إلى موافقة مستنيرة.",
          "يجب إبلاغ كل مشارك محتمل بشكل كافٍ بالأهداف والطرق ومصادر التمويل وتضارب المصالح والانتماءات المؤسسية والفوائد والمخاطر المتوقعة وعدم الراحة وحق الرفض أو الانسحاب.",
          "يجب الحصول على موافقة مستنيرة مكتوبة ما لم يُبرر إعفاء ووافقت عليه لجنة أخلاقيات.",
        ],
      },
      {
        titleEn: "Vulnerable Groups and Publication",
        titleAr: "الفئات الأكثر عرضة للخطر والنشر العلمي",
        bodyEn: [
          "Groups that are unable to give consent require additional protections; research should only be conducted when it benefits the group or cannot otherwise be performed.",
          "Every research study involving human subjects must be registered in a publicly accessible database before recruitment.",
          "Authors, editors, and publishers have ethical obligations to publish research results and to minimize publication bias.",
        ],
        bodyAr: [
          "تتطلب المجموعات غير القادرة على الموافقة حماية إضافية؛ يجب إجراء البحث فقط عندما يفيد المجموعة أو لا يمكن إجراؤه بطريقة أخرى.",
          "يجب تسجيل كل دراسة بحثية تشمل البشر في قاعدة بيانات متاحة للجمهور قبل تسجيل أول مشارك.",
          "للمؤلفين والمحررين والناشرين التزامات أخلاقية بنشر نتائج البحث وتقليل التحيز في النشر.",
        ],
      },
    ],
  },
  {
    slug: "ich-gcp",
    titleEn: "ICH-GCP Guidelines",
    titleAr: "إرشادات ICH-GCP",
    descEn: "Good Clinical Practice standards for clinical trial design, conduct, and reporting.",
    descAr: "معايير الممارسة السريرية الجيدة لتصميم التجارب السريرية وإجرائها وإبلاغها.",
    sections: [
      {
        titleEn: "Purpose and Scope",
        titleAr: "الغرض والنطاق",
        bodyEn: [
          "ICH Good Clinical Practice (GCP) is an international ethical and scientific quality standard for designing, conducting, recording, and reporting trials involving human subjects.",
          "Compliance provides public assurance that the rights, safety, and well-being of trial subjects are protected and that trial data are credible.",
        ],
        bodyAr: [
          "تُعد الممارسة السريرية الجيدة (GCP) معياراً دولياً للجودة الأخلاقية والعلمية لتصميم التجارب وإجرائها وتسجيلها والإبلاغ عنها على البشر.",
          "يوفر الامتثال ضماناً للجمهور بأن حقوق وسلامة ورفاهية المشاركين محمية وأن بيانات التجربة موثوقة.",
        ],
      },
      {
        titleEn: "Investigator Responsibilities",
        titleAr: "مسؤوليات الباحث الرئيسي",
        bodyEn: [
          "Investigators must be qualified by education, training, and experience and must comply with the protocol, GCP, and applicable regulations.",
          "Adequate resources, including qualified staff and facilities, must be available for the duration of the trial.",
          "Investigators are responsible for obtaining and documenting informed consent and for reporting adverse events per protocol.",
        ],
        bodyAr: [
          "يجب أن يكون الباحثون مؤهلين بالتعليم والتدريب والخبرة ويجب أن يلتزموا بالبروتوكول وGCP واللوائح المعمول بها.",
          "يجب توفر موارد كافية طوال مدة التجربة، بما في ذلك كوادر مؤهلة ومرافق مناسبة.",
          "الباحثون مسؤولون عن الحصول على الموافقة المستنيرة وتوثيقها والإبلاغ عن الأحداث الضارة وفق البروتوكول.",
        ],
      },
      {
        titleEn: "Protocol and Data Integrity",
        titleAr: "البروتوكول وسلامة البيانات",
        bodyEn: [
          "The protocol must be scientifically sound, clearly written, and approved by IRB/IEC before implementation.",
          "All trial data must be recorded, handled, and stored to permit accurate reporting and verification.",
          "Source documents must be retained to enable reconstruction and evaluation of the trial.",
        ],
        bodyAr: [
          "يجب أن يكون البروتوكول سليماً علمياً ومكتوباً بوضوح ومعتمداً من IRB/IEC قبل التنفيذ.",
          "يجب تسجيل جميع بيانات التجربة ومعالجتها وتخزينها للسماح بالإبلاغ والتحقق الدقيق.",
          "يجب الاحتفاظ بالوثائق المصدر لتمكين إعادة بناء التجربة وتقييمها.",
        ],
      },
      {
        titleEn: "Monitoring, Auditing, and Inspection",
        titleAr: "المراقبة والتدقيق والتفتيش",
        bodyEn: [
          "Trials should be monitored to verify compliance with protocol, GCP, and regulatory requirements.",
          "Regulatory authorities may inspect trial sites; investigators must permit access to source data and documents.",
          "Quality management systems should address protocol deviations and corrective actions.",
        ],
        bodyAr: [
          "يجب مراقبة التجارب للتحقق من الامتثال للبروتوكول وGCP والمتطلبات التنظيمية.",
          "يحق للجهات التنظيمية تفتيش مواقع التجارب؛ وعلى الباحثين إتاحة الوصول إلى البيانات والوثائق المصدرية.",
          "يجب أن تتناول أنظمة إدارة الجودة انحرافات البروتوكول والإجراءات التصحيحية.",
        ],
      },
    ],
  },
  {
    slug: "data-privacy",
    titleEn: "Data Privacy & Confidentiality Guide",
    titleAr: "دليل خصوصية وسرية البيانات",
    descEn: "Handling participant data under Saudi PDPL and research ethics requirements.",
    descAr: "التعامل مع بيانات المشاركين وفق نظام PDPL السعودي ومتطلبات أخلاقيات البحث.",
    sections: [
      {
        titleEn: "Legal Framework",
        titleAr: "الإطار القانوني",
        bodyEn: [
          "Researchers must comply with Saudi Arabia's Personal Data Protection Law (PDPL) and institutional data governance policies.",
          "Personal data includes any information that identifies or can identify a natural person, directly or indirectly.",
          "Document the legal basis for each use. Before processing research data without consent, check the conditions in PDPL Article 27 and its implementing rules with your institution. Assess any transfer outside Saudi Arabia separately.",
        ],
        bodyAr: [
          "يجب على الباحثين الامتثال لنظام حماية البيانات الشخصية السعودي (PDPL) وسياسات حوكمة البيانات المؤسسية.",
          "تشمل البيانات الشخصية أي معلومات تحدد أو يمكن أن تحدد شخصاً طبيعياً، بشكل مباشر أو غير مباشر.",
          "وثّق المسوّغ النظامي لكل استخدام. قبل معالجة بيانات البحث دون موافقة، تحقّق مع مؤسستك من شروط المادة السابعة والعشرين من نظام حماية البيانات الشخصية ولائحته التنفيذية. قيّم أي نقل للبيانات خارج السعودية بصورة مستقلة.",
        ],
      },
      {
        titleEn: "Minimization and Security",
        titleAr: "التقليل والأمن",
        bodyEn: [
          "Collect only data necessary for the research objectives; avoid collecting identifiable data when de-identified data suffices.",
          "Use encryption for data at rest and in transit; restrict access on a need-to-know basis.",
          "Maintain audit trails for access to sensitive research datasets.",
        ],
        bodyAr: [
          "اجمع فقط البيانات اللازمة لأهداف البحث؛ تجنب جمع بيانات قابلة للتحديد عندما تكفي البيانات مجهولة الهوية.",
          "استخدم التشفير للبيانات المخزنة والمنقولة؛ قيّد الوصول على أساس الحاجة للمعرفة.",
          "حافظ على سجلات تدقيق للوصول إلى مجموعات البيانات البحثية الحساسة.",
        ],
      },
      {
        titleEn: "Retention and Breach Response",
        titleAr: "الاحتفاظ والاستجابة للاختراق",
        bodyEn: [
          "Define retention periods aligned with IRB approval and legal requirements; securely destroy data when no longer needed.",
          "Report data breaches to institutional authorities and, where required, to the Saudi Data & AI Authority without undue delay.",
          "Include confidentiality measures in informed consent and staff training.",
        ],
        bodyAr: [
          "حدد فترات الاحتفاظ بما يتوافق مع موافقة IRB والمتطلبات القانونية؛ دمّر البيانات بشكل آمن عندما لم تعد مطلوبة.",
          "أبلغ عن اختراقات البيانات للسلطات المؤسسية، وحيث يلزم، لهيئة البيانات والذكاء الاصطناعي السعودية دون تأخير غير مبرر.",
          "ضمّن تدابير السرية في نموذج الموافقة المستنيرة وفي تدريب فريق العمل.",
        ],
      },
    ],
  },
  {
    slug: "privacy-policy",
    titleEn: "Privacy Policy",
    titleAr: "سياسة الخصوصية",
    descEn: "How IRB Saudi Arabia collects, uses, and protects your personal information.",
    descAr: "كيف تجمع منصة IRB السعودية معلوماتك الشخصية وتستخدمها وتحميها.",
    sections: [
      {
        titleEn: "What we collect and why",
        titleAr: "ما نجمعه من بيانات وأسباب جمعها",
        bodyEn: [
          "IRB Saudi Arabia uses your name, email address, affiliation and sign-in identifiers to manage your account. A mobile number is optional. Authorized appointment staff can search by name, email or full mobile number.",
          "We use investigator details, draft and submitted protocols, chat messages, attachments and declarations to prepare and process your application. Review records, decisions and appeals support follow-up and verification. Support requests and activity logs help resolve issues and investigate misuse.",
          "Use the designated fields for investigator details. Do not enter participant data, medical records, confidential material or credentials in study text, chat or attachments. Check your institution’s sharing rules before uploading anything.",
        ],
        bodyAr: [
          "تستخدم منصة IRB السعودية اسمك وبريدك الإلكتروني وجهة عملك ومعرّفات تسجيل الدخول لإدارة حسابك. إضافة رقم الجوال اختيارية. يمكن للمخوّلين بالتعيين البحث بالاسم أو البريد الإلكتروني أو رقم الجوال الكامل.",
          "نستخدم بيانات الباحثين ومسودات البروتوكولات والنسخ المقدّمة ورسائل المحادثة والمرفقات والإقرارات لإعداد طلبك ومعالجته. تتيح سجلات المراجعة والقرارات والتظلمات المتابعة والتحقق. وتساعد طلبات الدعم وسجلات النشاط في حل المشكلات والتحقيق في إساءة الاستخدام.",
          "استخدم الحقول المخصصة لبيانات الباحثين. لا تُدخل بيانات المشاركين أو السجلات الطبية أو المواد السرية أو بيانات الدخول في نص الدراسة أو المحادثة أو المرفقات. تحقّق من ضوابط المشاركة لدى مؤسستك قبل رفع أي ملف.",
        ],
      },
      {
        titleEn: "AI assistance and processing outside Saudi Arabia",
        titleAr: "المساعدة بالذكاء الاصطناعي والمعالجة خارج السعودية",
        bodyEn: [
          "Drafting assistance is optional. If you use chat, writing assistance or a draft check, an external AI provider may receive your messages and relevant draft content. You can complete the manual form and save your draft without requesting these services.",
          "Formal submissions and requests for advisory feedback require your explicit permission to automatically screen the exact version you confirm. After privacy checks, MiniMax, an external AI service provider, may process the study title, design, funding, duration and protocol text outside Saudi Arabia. This screening excludes contact fields, attachments and chat. Keep identifiers out of free text.",
          "Only the platform owner can view the detailed automated screening results. AI can miss issues. It cannot grant or refuse ethics approval. If your institution restricts external processing, keep the draft unsubmitted and ask your institution for an alternative route.",
        ],
        bodyAr: [
          "المساعدة في إعداد المسودة اختيارية. إذا استخدمت المحادثة أو المساعدة في الكتابة أو فحص المسودة، فقد يتلقى مزوّد ذكاء اصطناعي خارجي رسائلك والمحتوى ذا الصلة من المسودة. يمكنك تعبئة النموذج يدوياً وحفظ المسودة دون طلب هذه الخدمات.",
          "يتطلب التقديم الرسمي وطلب الملاحظات الاستشارية موافقتك الصريحة على الفحص الآلي للنسخة التي تؤكدها تحديداً. بعد فحوص الخصوصية، قد يعالج مزوّد خدمة الذكاء الاصطناعي الخارجي MiniMax عنوان الدراسة وتصميمها وتمويلها ومدتها ونص البروتوكول خارج السعودية. يستثني هذا الفحص حقول التواصل والمرفقات والمحادثة. تجنّب إدخال المعرّفات الشخصية في النص الحر.",
          "يطّلع مالك المنصة وحده على نتائج الفحص الآلي التفصيلية. قد يُغفل الذكاء الاصطناعي مشكلات، ولا يملك صلاحية منح الموافقة الأخلاقية أو رفضها. إذا كانت مؤسستك تقيّد المعالجة الخارجية، فاحتفظ بالمسودة دون تقديمها واستفسر منها عن مسار بديل.",
        ],
      },
      {
        titleEn: "Access and public verification",
        titleAr: "الوصول والتحقق العام",
        bodyEn: [
          "Authorized platform staff and assigned reviewers use application information for support, review and follow-up. Service providers may process information to host the platform, store files, deliver email and provide AI assistance.",
          "Anyone with an approval reference can verify its status and recorded dates, including any withdrawal. The separate public registry, if enabled, can list the approval reference, study title, principal investigator’s name, institution, study type, review category and approval date for approved studies.",
        ],
        bodyAr: [
          "يستخدم موظفو المنصة المخوّلون والمراجعون المكلّفون بيانات الطلب لتقديم الدعم والمراجعة والمتابعة. قد يعالج مزوّدو الخدمات معلومات لاستضافة المنصة وتخزين الملفات وإيصال البريد الإلكتروني وتقديم المساعدة بالذكاء الاصطناعي.",
          "يستطيع من لديه رقم الموافقة التحقق من حالتها وتواريخها المسجّلة، بما في ذلك أي سحب للموافقة. وقد يعرض السجل العام المنفصل، عند تفعيله، رقم الموافقة وعنوان الدراسة واسم الباحث الرئيس ومؤسسته ونوع الدراسة وفئة المراجعة وتاريخ الموافقة للدراسات المعتمدة.",
        ],
      },
      {
        titleEn: "Public page statistics",
        titleAr: "إحصاءات الصفحات العامة",
        bodyEn: [
          "We measure visits to selected public pages using a temporary random page-session ID, the page path, device category and country when available. We skip application and verification pages, exclude query strings, and respect Do Not Track and Global Privacy Control. These counts use no tracking cookies or third-party analytics scripts.",
        ],
        bodyAr: [
          "نقيس زيارات صفحات عامة محددة بمعرّف جلسة عشوائي مؤقت ومسار الصفحة وفئة الجهاز والدولة إن توفرت. نستثني صفحات الطلبات والتحقق ومعاملات الروابط، ونحترم إشارات عدم التتبع والتحكم العالمي في الخصوصية. لا نستخدم ملفات تعريف ارتباط للتتبع أو برامج تحليلات خارجية لهذا القياس.",
        ],
      },
      {
        titleEn: "Your rights, retention and contact",
        titleAr: "حقوقك والاحتفاظ بالبيانات والتواصل",
        bodyEn: [
          "To ask how your data is used, request access or a copy, correct or complete your data, request destruction or withdraw consent for future processing, use Support or email committee@irb-sa.org. Identify your request without including study details or participant information.",
          "Requests are subject to applicable legal obligations. Withdrawing consent does not undo earlier processing. Decision and audit records may need to be retained after account deletion. Before sharing restricted information, ask for the applicable retention period, recipients, processing locations and transfer safeguards.",
        ],
        bodyAr: [
          "للاستفسار عن استخدام بياناتك أو طلب الوصول إليها أو الحصول على نسخة منها أو تصحيحها أو استكمالها أو طلب إتلافها أو العدول عن موافقتك على المعالجة اللاحقة، استخدم صفحة الدعم أو راسلنا على committee@irb-sa.org. حدّد طلبك دون ذكر تفاصيل الدراسة أو بيانات المشاركين.",
          "تخضع الطلبات للالتزامات النظامية المنطبقة. لا يلغي العدول عن الموافقة المعالجة السابقة، وقد يلزم الاحتفاظ بسجلات القرارات والتدقيق بعد حذف الحساب. استفسر عن مدة الاحتفاظ والجهات المتلقية ومواقع المعالجة وضمانات النقل قبل مشاركة أي معلومات مقيّدة.",
        ],
      },
    ],
  },
];

export function getGuidelineBySlug(slug: string): GuidelineDoc | undefined {
  return GUIDELINE_DOCS.find(d => d.slug === slug);
}
