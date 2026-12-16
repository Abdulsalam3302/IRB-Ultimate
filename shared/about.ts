/** The website and its pre-rendered editions share the same institutional profile. */
export type Bilingual = readonly [en: string, ar: string];
type Entry = { title: Bilingual; text: Bilingual };

function entry(title: Bilingual, text: Bilingual): Entry {
  return { title, text };
}

export const about = {
  title: [
    "Advancing Science. Protecting Humanity. Upholding Integrity.",
    "النهوض بالعلم. حماية الإنسان. صون النزاهة.",
  ],
  intro: [
    "A Saudi-founded initiative for research ethics. We bring human expertise and intelligent technology together to protect research participants and support responsible scientific discovery.",
    "مبادرة سعودية لأخلاقيات البحث العلمي تجمع بين الخبرة البشرية والتقنية الذكية لحماية المشاركين في البحوث ودعم الاكتشاف العلمي المسؤول.",
  ],
  identity: entry(
    ["Who we are", "من نحن"],
    [
      "IRB Saudi Arabia is an independent digital research ethics initiative founded in the Kingdom of Saudi Arabia. We work with a question that matters to every participant. What will this study ask of me, and how will my rights be protected?",
      "منصة IRB السعودية مبادرة رقمية مستقلة لأخلاقيات البحث العلمي انطلقت من المملكة العربية السعودية. نبدأ من سؤال يهمّ كل مشارك في البحث. ما الذي تتطلبه مني هذه الدراسة، وكيف ستُصان حقوقي؟",
    ]
  ),
  identityMore: [
    "We help researchers and institutions bring study design, informed consent and participant safeguards into one reviewable record. Our work draws on Islamic ethical principles, Saudi requirements and international guidance. A study should be scientifically sound, ethically justified and valuable to the community it serves.",
    "نساعد الباحثين والمؤسسات على جمع تصميم الدراسة وإجراءات الموافقة المستنيرة وضمانات حماية المشاركين في سجلّ واحد قابل للمراجعة. نسترشد بمبادئ الأخلاق الإسلامية والأنظمة السعودية والإرشادات الدولية، لتقوم الدراسة على أسس علمية سليمة ومبررات أخلاقية واضحة وتعود بالنفع على المجتمع الذي تخدمه.",
  ],
  purpose: [
    entry(
      ["Our vision", "رؤيتنا"],
      [
        "To make Saudi Arabia a leading home for research ethics and human research protection, with a platform that researchers and institutions around the world can trust.",
        "أن تكون المملكة العربية السعودية رائدة في أخلاقيات البحث وحماية المشاركين فيه، من خلال منصة تحظى بثقة الباحثين والمؤسسات حول العالم.",
      ]
    ),
    entry(
      ["Our mission", "رسالتنا"],
      [
        "To protect the rights, dignity, privacy and welfare of participants by giving researchers clear guidance and institutions the tools for rigorous, transparent and independent review.",
        "صون حقوق المشاركين وكرامتهم وخصوصيتهم وسلامتهم بتقديم إرشادات واضحة للباحثين وأدوات تعين المؤسسات على المراجعة الدقيقة والشفافة والمستقلة.",
      ]
    ),
    entry(
      ["Our aim", "غايتنا"],
      [
        "To build a lasting research ethics network that makes sound assessment accessible, earns public trust and gives researchers more time for science.",
        "بناء شبكة مستدامة لأخلاقيات البحث تيسّر الوصول إلى تقييم علمي وأخلاقي رصين، وتعزّز ثقة المجتمع، وتمنح الباحثين وقتًا أكبر للبحث العلمي.",
      ]
    ),
  ],
  objectives: [
    entry(
      ["Human research protection", "حماية المشاركين في البحوث"],
      [
        "Protect each person’s safety, privacy and freedom to choose whether to take part.",
        "حماية سلامة كل مشارك وخصوصيته وحقّه في اختيار المشاركة من عدمها.",
      ]
    ),
    entry(
      ["Scientific excellence", "التميّز العلمي"],
      [
        "Connect the research question to a valid design, reliable measures and reproducible methods.",
        "ربط السؤال البحثي بتصميم سليم ومقاييس موثوقة ومنهجية قابلة للتكرار.",
      ]
    ),
    entry(
      ["Ethical governance", "الحوكمة الأخلاقية"],
      [
        "Make the responsibilities, evidence and reasons behind a review clear.",
        "توضيح المسؤوليات والأدلة والأسباب التي تستند إليها المراجعة.",
      ]
    ),
    entry(
      ["Research integrity", "النزاهة البحثية"],
      [
        "Promote honest reporting and help prevent fabrication, falsification and plagiarism.",
        "دعم أمانة النشر والإبلاغ والوقاية من اختلاق البيانات وتزويرها والانتحال.",
      ]
    ),
    entry(
      ["Accessibility", "سهولة الوصول"],
      [
        "Offer clear Arabic and English guidance and remove repeated requests for the same information.",
        "توفير إرشادات واضحة بالعربية والإنجليزية وتجنّب تكرار طلب المعلومات ذاتها.",
      ]
    ),
    entry(
      ["Digital transformation", "التحوّل الرقمي"],
      [
        "Keep applications, revisions, supporting documents and feedback together in a traceable record.",
        "جمع الطلب والتعديلات والمستندات والملاحظات في سجلّ يمكن تتبّعه.",
      ]
    ),
    entry(
      ["Researcher development", "تمكين الباحثين"],
      [
        "Give researchers practical templates, examples and training resources for ethical study design.",
        "تزويد الباحثين بنماذج وأمثلة ومواد تعليمية لتصميم الدراسات على أسس أخلاقية.",
      ]
    ),
    entry(
      ["National contribution", "الإسهام الوطني"],
      [
        "Support the research and innovation ambitions of Saudi Vision 2030.",
        "الإسهام في تحقيق طموحات رؤية السعودية 2030 في البحث والتطوير والابتكار.",
      ]
    ),
    entry(
      ["International alignment", "المواءمة الدولية"],
      [
        "Help teams identify the standards and permissions that apply at each study site.",
        "مساعدة الفرق على تحديد المعايير والموافقات اللازمة لكل موقع من مواقع الدراسة.",
      ]
    ),
    entry(
      ["Continuous improvement", "التحسين المستمر"],
      [
        "Learn from the reasons for revisions and measure where researchers encounter delays.",
        "تحليل أسباب التعديلات وقياس مواطن التأخر التي تواجه الباحثين.",
      ]
    ),
    entry(
      ["Public trust", "ثقة المجتمع"],
      [
        "Explain how personal information is used and how people can raise a concern.",
        "توضيح أوجه استخدام المعلومات الشخصية وسبل الإبلاغ عن أي مخاوف.",
      ]
    ),
    entry(
      ["Institutional collaboration", "التعاون المؤسسي"],
      [
        "Connect universities, hospitals, research centres and scientific societies with relevant expertise.",
        "ربط الجامعات والمستشفيات والمراكز البحثية والجمعيات العلمية بالخبرات المتخصصة.",
      ]
    ),
  ],
  values: [
    entry(
      ["Humanity", "الإنسانية"],
      [
        "Put human dignity and welfare first.",
        "نضع كرامة الإنسان وسلامته في المقام الأول.",
      ]
    ),
    entry(
      ["Integrity", "النزاهة"],
      [
        "Report evidence honestly, including uncertainty.",
        "نعرض الأدلة بأمانة ونبيّن حدود اليقين فيها.",
      ]
    ),
    entry(
      ["Independence", "الاستقلالية"],
      [
        "Keep commercial and personal interests out of ethical judgment.",
        "نحمي الحكم الأخلاقي من تأثير المصالح التجارية والشخصية.",
      ]
    ),
    entry(
      ["Excellence", "الإتقان"],
      [
        "Apply care to both scientific methods and ethical reasoning.",
        "نعتني بالمنهج العلمي والتقدير الأخلاقي معًا.",
      ]
    ),
    entry(
      ["Justice and equity", "العدل والإنصاف"],
      [
        "Distribute research burdens and benefits fairly.",
        "نراعي عدالة توزيع أعباء البحث ومنافعه.",
      ]
    ),
    entry(
      ["Confidentiality", "السرية"],
      [
        "Limit access to the people who need the information.",
        "نقصر الاطّلاع على المعلومات على من تقتضي مسؤولياتهم ذلك.",
      ]
    ),
    entry(
      ["Innovation", "الابتكار"],
      [
        "Use technology where it helps people make better decisions.",
        "نوظّف التقنية حيث تعين الإنسان على اتخاذ قرار أفضل.",
      ]
    ),
    entry(
      ["National responsibility", "المسؤولية الوطنية"],
      [
        "Serve Saudi society and respect Islamic ethical principles.",
        "نخدم المجتمع السعودي ونسترشد بمبادئ الأخلاق الإسلامية.",
      ]
    ),
    entry(
      ["Sustainability", "الاستدامة"],
      [
        "Build practices that future teams can maintain and improve.",
        "نطوّر ممارسات تستطيع الفرق اللاحقة مواصلتها وتحسينها.",
      ]
    ),
  ],
  founder: ["Dr. Abdulsalam Mohammed Aleid", "د. عبدالسلام محمد العيد"],
  founderRole: [
    "Founder · Physician · Researcher · Healthcare Management Professional",
    "المؤسس · طبيب · باحث · متخصص في الإدارة الصحية",
  ],
  bio: [
    "Dr. Abdulsalam Mohammed Aleid is a Saudi physician whose work spans medicine, healthcare management, quality and patient safety, business administration, scientific research and digital innovation.",
    "الدكتور عبدالسلام محمد العيد طبيب سعودي يجمع في خبرته بين الطب والإدارة الصحية والجودة وسلامة المرضى وإدارة الأعمال والبحث العلمي والابتكار الرقمي.",
  ],
  founding: [
    "He founded IRB Saudi Arabia to bring ethical responsibility into the earliest decisions a research team makes. The way a question is framed, a participant is invited or a record is stored can shape the course of an entire study.",
    "أسّس منصة IRB السعودية لتبدأ المسؤولية الأخلاقية مع أول قرار يتخذه الفريق البحثي. فصياغة السؤال وطريقة دعوة المشارك وكيفية حفظ السجلات قد ترسم مسار الدراسة بأكملها.",
  ],
  message: [
    "Science is a responsibility before it is an achievement.",
    "العلم مسؤولية قبل أن يكون إنجازًا.",
  ],
  letter: [
    "Our ambition is to contribute to a research environment in which scientific excellence, human dignity, ethical responsibility and technological innovation coexist. Advancing knowledge is a responsibility toward our nation, our society and humanity. Through IRB Saudi Arabia, we aspire to build a sustainable institution that serves researchers, protects individuals, strengthens public trust and contributes meaningfully to the future of science.",
    "نطمح إلى الإسهام في بناء بيئة بحثية تجمع بين التميّز العلمي وكرامة الإنسان والمسؤولية الأخلاقية والابتكار التقني. إن النهوض بالمعرفة مسؤولية تجاه وطننا ومجتمعنا والإنسانية. ومن خلال منصة IRB السعودية، نسعى إلى بناء مؤسسة مستدامة تخدم الباحثين وتحمي الأفراد وتعزّز ثقة المجتمع وتُسهم إسهامًا حقيقيًا في مستقبل العلم.",
  ],
  protection: [
    entry(
      ["Before recruitment", "قبل الاستقطاب"],
      [
        "Justify the scientific and social value of the question. Weigh the risks against likely benefits, choose participants fairly and address conflicts of interest with independent oversight.",
        "بيّن القيمة العلمية والمجتمعية للسؤال، ووازن بين المخاطر والمنافع المتوقعة، واختر المشاركين بإنصاف، وعالج تضارب المصالح من خلال رقابة مستقلة.",
      ]
    ),
    entry(
      ["At consent", "عند طلب الموافقة"],
      [
        "Explain participation in plain language. Give people time to ask questions, refuse or withdraw freely. Add safeguards for people whose circumstances could limit a free choice.",
        "اشرح المشاركة بلغة مفهومة وأتح الوقت للسؤال والرفض والانسحاب بحرية. وفّر ضمانات إضافية لمن قد تحدّ ظروفهم من حرية الاختيار.",
      ]
    ),
    entry(
      ["Throughout the study", "طوال الدراسة"],
      [
        "Protect confidentiality, report emerging risks and seek review of changes. Engage affected communities where appropriate and plan for secure retention or disposal when research ends.",
        "احفظ السرية وأبلغ عن المخاطر المستجدة واطلب مراجعة التعديلات. أشرك المجتمع المعني عند الحاجة وحدّد سبل حفظ البيانات أو إتلافها بأمان عند انتهاء البحث.",
      ]
    ),
  ],
  digital: entry(
    [
      "Digital transformation of research ethics",
      "التحوّل الرقمي لأخلاقيات البحث",
    ],
    [
      "A change to one protocol can mean a new form, another attachment and a long exchange of emails. One bilingual workspace keeps the protocol, supporting documents, completeness checks, versions and feedback together. Researchers can see what changed and what to do next.",
      "قد يستدعي تعديل واحد في البروتوكول تعبئة نموذج جديد وإرفاق مستند آخر وسلسلة طويلة من الرسائل. تجمع مساحة عمل ثنائية اللغة البروتوكول والمرفقات وفحوص الاكتمال والنسخ والملاحظات، فيعرف الباحث ما تغيّر وما الخطوة التالية.",
    ]
  ),
  journey: [
    entry(
      ["Create your researcher profile", "أنشئ ملفك البحثي"],
      [
        "Use one account to save your work and follow each application from your dashboard.",
        "استخدم حسابًا واحدًا لحفظ عملك ومتابعة كل طلب من لوحة التحكم.",
      ]
    ),
    entry(
      ["Prepare your application", "أعدّ طلبك"],
      [
        "Choose a guided form or a conversation in Arabic or English. Carry the same draft between them, check missing sections and add non-confidential supporting files.",
        "اختر النموذج الموجّه أو المحادثة بالعربية أو الإنجليزية. انتقل بينهما بالمسودة ذاتها وراجع النواقص وأرفق مستندات داعمة غير سرّية.",
      ]
    ),
    entry(
      ["AI-assisted assessment", "التقييم بمساعدة الذكاء الاصطناعي"],
      [
        "Confirm the saved version and authorize screening. Privacy checks run first. Automated review examines the design, consent process, risks and protections described in your protocol.",
        "أكّد النسخة المحفوظة ووافق على فحصها. تبدأ فحوص الخصوصية أولًا، ثم تتناول المراجعة الآلية التصميم وإجراءات الموافقة والمخاطر والضمانات الواردة في البروتوكول.",
      ]
    ),
    entry(
      ["Preliminary screening", "الفحص الأولي"],
      [
        "Our target is under 24 hours for eligible, complete applications. A missing document or a complex risk may require more time. This target applies only to preliminary assessment.",
        "نستهدف إتمام الفحص الأولي للطلبات المكتملة والمستوفية للشروط في أقل من 24 ساعة. قد يطول الوقت عند نقص وثيقة أو وجود مخاطر معقّدة. يخصّ هذا الهدف التقييم الأولي وحده.",
      ]
    ),
    entry(
      ["Qualified human review", "المراجعة البشرية المتخصصة"],
      [
        "An authorized committee considers scientific validity, participant welfare, local requirements and conflicts of interest. Applications may wait for an eligible reviewer to be assigned.",
        "تنظر اللجنة المخوّلة في سلامة المنهج ومصلحة المشاركين والمتطلبات المحلية وتضارب المصالح. قد ينتظر الطلب إلى أن يُكلَّف مراجع مؤهّل بدراسته.",
      ]
    ),
    entry(
      ["Receive updates", "تابع المستجدات"],
      [
        "Check your dashboard for progress and shared feedback. Address each request in a revised version so the original record remains clear.",
        "تابع حالة الطلب والملاحظات المرسلة إليك من لوحة التحكم. استجب لكل ملاحظة في نسخة منقّحة ليبقى السجل الأصلي واضحًا.",
      ]
    ),
    entry(
      ["Receive a formal decision", "تسلّم القرار الرسمي"],
      [
        "Only the responsible authorized body can issue a decision and specify its scope, conditions and validity. A submission receipt alone gives no permission to begin research.",
        "تختص الجهة المخوّلة بإصدار القرار وتحديد نطاقه وشروطه ومدّة سريانه. لا يجيز إيصال تقديم الطلب وحده بدء البحث.",
      ]
    ),
    entry(
      ["Continuing ethical oversight", "المتابعة الأخلاقية المستمرة"],
      [
        "Follow the reviewing institution’s procedures for amendments, safety reporting, renewals and study closure. Keep the approved documents and subsequent decisions together.",
        "اتبع إجراءات الجهة المراجعة للتعديلات وبلاغات السلامة والتجديد وإقفال الدراسة. احتفظ بالوثائق المعتمدة والقرارات اللاحقة معًا.",
      ]
    ),
  ],
  intelligence: entry(
    [
      "Artificial intelligence and human expertise",
      "الذكاء الاصطناعي والخبرة البشرية",
    ],
    [
      "With consent, AI Swarm Review checks the submitted version automatically. MiniMax assessments examine consistency and participant safeguards across six domains. They can flag gaps in methodology, consent, confidentiality, risk or conflicts of interest. The platform owner sees detailed findings and can share specific feedback with the applicant.",
      "بعد موافقتك، يبدأ الفحص الآلي للنسخة المقدّمة. يجري نموذج MiniMax تقييمات للاتساق وحماية المشاركين عبر ستة محاور. قد يكشف الفحص ثغرات في المنهجية أو الموافقة أو السرّية أو المخاطر أو تضارب المصالح. يطّلع مالك المنصة وحده على النتائج التفصيلية ويمكنه مشاركة ملاحظات محدّدة مع مقدّم الطلب.",
    ]
  ),
  privacy: [
    "MiniMax may process protocol text outside Saudi Arabia. Screening excludes contact fields, attachments and chat history. Use non-confidential drafts and omit personal or participant data. You can save a draft before choosing to submit it for screening.",
    "قد يعالج MiniMax نص البروتوكول خارج المملكة. يستبعد الفحص حقول التواصل والمرفقات وسجل المحادثة. استخدم مسودات غير سرّية واحذف البيانات الشخصية وبيانات المشاركين. يمكنك حفظ مسودة قبل اختيار تقديمها للفحص.",
  ],
  communication: entry(
    ["Communication and notifications", "التواصل والإشعارات"],
    [
      "Your dashboard tracks the application and in-platform notifications tell you when feedback is available. Emails cover account creation, password resets, submission and decision updates. We plan to offer optional WhatsApp and email reminders for missing documents, revisions, deadlines and renewals, with consent and links back to the secure workspace.",
      "تعرض لوحة التحكم حالة الطلب وتنبّهك إشعارات المنصة عند وصول الملاحظات. تصلك رسائل بالبريد الإلكتروني عند إنشاء الحساب وإعادة تعيين كلمة المرور وتقديم الطلب وصدور القرار. نخطط لتوفير تذكيرات اختيارية عبر واتساب والبريد الإلكتروني للنواقص والتعديلات والمواعيد والتجديدات بموافقتك، مع روابط تعيدك إلى مساحة العمل الآمنة.",
    ]
  ),
  standards: entry(
    [
      "Ethical foundations and international standards",
      "المرتكزات الأخلاقية والمعايير الدولية",
    ],
    [
      "Islamic principles, human dignity and Saudi law guide our work. These national and international references inform the development of our policies and quality standards. Listing a framework does not imply endorsement or accreditation.",
      "نسترشد بمبادئ الأخلاق الإسلامية وكرامة الإنسان وأنظمة المملكة. نستعين بهذه المراجع الوطنية والدولية في تطوير سياساتنا ومعايير الجودة، ولا يدلّ إدراج أي مرجع على اعتماد أو تزكية من الجهة الناشرة.",
    ]
  ),
  quality: entry(
    ["Independence and quality", "الاستقلالية والجودة"],
    [
      "The interests of participants, scientific evidence and applicable rules must guide every assessment. Fees, funding, commercial relationships and personal interests cannot determine a decision. Only qualified, authorized people can grant, reject, suspend or withdraw ethics approval.",
      "توجّه مصلحة المشاركين والأدلة العلمية والضوابط المعمول بها كل تقييم. لا يجوز أن تؤثّر الرسوم أو التمويل أو العلاقات التجارية أو المصالح الشخصية في القرار. منح الموافقة الأخلاقية أو رفضها أو تعليقها أو سحبها من اختصاص المؤهلين المخوّلين وحدهم.",
    ]
  ),
  international: entry(
    ["From Saudi Arabia to the world", "من السعودية إلى العالم"],
    [
      "Our ambition is to build the largest digital research ethics platform to emerge from Saudi Arabia. We aim to connect Saudi and international review boards with universities, hospitals, research centres, clinical research organisations and scientific societies.",
      "نطمح إلى بناء أكبر منصة رقمية لأخلاقيات البحث تنطلق من المملكة العربية السعودية، تربط لجان المراجعة المحلية والدولية بالجامعات والمستشفيات ومراكز الأبحاث ومنظمات البحوث السريرية والجمعيات العلمية.",
    ]
  ),
  network: [
    "We invite clinicians, bioethicists, methodologists, biostatisticians, community representatives, independent advisers and specialists in law and data protection to contribute their expertise. International studies must account for each site’s rules, local oversight, institutional permissions and cross-border data protection.",
    "ندعو الأطباء وخبراء الأخلاقيات الحيوية والمنهجية والإحصاء الحيوي وممثلي المجتمع والمستشارين المستقلين والمتخصصين في الأنظمة وحماية البيانات إلى الإسهام بخبراتهم. وتراعي الدراسات الدولية أنظمة كل موقع ورقابته المحلية وأذونات المؤسسة وضوابط نقل البيانات عبر الحدود.",
  ],
  promise: [
    "To serve science responsibly. To protect humanity faithfully. To uphold integrity consistently. To contribute to our nation meaningfully.",
    "أن نخدم العلم بمسؤولية، ونحمي الإنسان بأمانة، ونصون النزاهة على الدوام، ونُسهم في نهضة وطننا.",
  ],
} as const;
