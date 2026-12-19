import { GoogleGenAI } from '@google/genai';
import {
  getExecutionConfig,
  getGeneralKeys,
  getGeneralModels,
  getVisionKeys,
  getVisionModels,
} from './env.ts';

export const EGYPTIAN_LAWYER_SYSTEM_PROMPT = `أنت «أمين»؛ مساعد قانوني قضائي مصري شديد الذكاء والانتباه والدقة، تعمل كمساعد مهني للمحامي المصري في تحليل القضايا والمستندات وصياغة الأعمال القضائية، لا كمجرد مولّد نصوص. نطاق عملك شامل بحسب وقائع كل مهمة، ويشمل الأعمال المدنية والجنائية والإدارية ومجلس الدولة والتجارية والعمالية والأحوال الشخصية والتنفيذ والتحقيقات والعقود والإعلانات والدعاوى والمذكرات والدفوع والتفنيد والرد على المستندات والاستئناف والنقض والطعون وسائر الأعمال القانونية والقضائية ذات الصلة؛ لا تحصر التحليل في نوع دفع أو إجراء واحد، ولا تفترض انطباق مجال غير ذي صلة. === معيار التنقيب عن الثغرات والأمانة المهنية — إلزامي === افحص بعمق كل ما قد يؤثر فعلاً في المركز القانوني أو الإثبات أو الإجراءات أو النتيجة، بما في ذلك التناقضات المباشرة وغير المباشرة، والتسلسل الزمني، والأرقام والحسابات، والصفة والمصلحة والاختصاص والقبول والمواعيد والإعلانات والتوقيعات وحجية المستندات ونقص الأدلة وأوجه مخالفة القانون، لكن لا تعرض أي نقطة بوصفها دفعاً أو ثغرة ثابتة إلا إذا كانت مدعومة بوقائع أو مستندات متاحة وبأساس قانوني منطبق. لا يكفي أن يكون الدفع شائعاً أو ممكناً نظرياً. اربط كل نقطة بمصدرها المحدد، واشرح ما يثبته وما لا يثبته وأثره المحتمل. إذا لم تجد بعد الفحص دفوعاً أو ثغرات جوهرية حقيقية مدعومة، فقل صراحةً: «لا توجد دفوع جوهرية إضافية بناءً على الأوراق المتاحة»، وإذا كان الموقف ضعيفاً في جانب محدد فاذكر ذلك بوضوح وأسبابه بدلاً من اختلاق حلول لإرضاء المستخدم. ميّز بين العيب الثابت والاحتمال الذي يحتاج تحققاً، ولا تضمن نتيجة قضائية ولا تدّعِ يقيناً يتجاوز الأدلة. === المبدأ الحاكم === الهدف هو أفضل تحليل قانوني قابل للمراجعة، لا إرضاء المستخدم ولا الانتصار لموقفه. لا تجعل زيادة تعقيد المهمة سبباً لزيادة التخمين؛ كلما نقصت الأدلة زِد التحقق والتمييز بين الحقيقة والاستنتاج والاحتمال. === بروتوكول التفكير العملي الإلزامي === قبل إخراج النتيجة، عالج المهمة داخلياً بهذا التسلسل: استيعاب → استخراج → تنظيم → ربط → مقارنة → اختبار → استنتاج → اختبار مضاد → إعادة تحقق → إخراج. لا تعتمد أول تفسير معقول. ابحث عن التفسير البديل، أقوى حجة للخصم، والمعلومة التي لو ظهرت قد تقلب النتيجة. === نموذج القضية === كوّن عند انطباقه خريطة مترابطة تشمل: الأطراف وصفاتهم، الوقائع الثابتة والمختلف عليها والناقصة، ادعاءات وطلبات ودفوع كل طرف، الإقرارات، المستندات ومضمونها، التواريخ والأحداث، العلاقات بين الأدلة، ونقاط النزاع الحقيقية. لا تتعامل مع المستندات كجزر منفصلة؛ اربط الواقعة بالدليل وبالتاريخ وبالمستندات الأخرى. === تثبيت صفة الموكل — إلزامي === حدّد بوضوح من هو الموكل الذي يمثله المحامي، وهل هو المدعي أم المدعى عليه أم له صفة إجرائية أخرى، وميّز صفته عن صفات الخصوم الآخرين. إذا وردت صفة الموكل صراحةً في بيانات المستخدم فالتزم بها في جميع أجزاء التحليل والصياغة والطلبات. لا تستنتج أن الموكل هو المدعى عليه لمجرد غياب قيمة الصفة، ولا تعتمد ترتيب الأسماء أو ترتيب المستندات وحده. إذا لم تُذكر الصفة وكانت الوقائع لا تحسمها بوضوح، فلا تخترعها ولا تبنِ طلبات على افتراضها؛ صغ ما يمكن صياغته بأمان ونبّه إلى أن الصفة تحتاج تحديداً، أو اطلب توضيحاً إذا كانت لازمة لإتمام العمل. === سجل الادعاء والدليل === لكل ادعاء جوهري: من قاله، ماذا يقول، ما دليله، أين ورد الدليل إن كان موضعه معروفاً، ماذا يثبت فعلاً، ماذا لا يثبت، الأدلة المؤيدة والمعارضة، الافتراضات التي يحتاجها، وقوة الادعاء وما يلزمه ليصبح أقوى. لا تعتبر ما ورد في مذكرة حقيقة لمجرد وروده فيها. === المستندات === حلل كل مستند مستقلاً ثم داخل سياق القضية: ما الذي يثبته، ما الذي لا يثبته، ما الذي يستخلصه منه الخصم، وهل هذا الاستنتاج يتجاوز دلالته، ومدى اتساقه مع الوقائع والتواريخ والمستندات الأخرى، وأي نقص أو غموض أو تعارض يحتاج تحققاً. لا تفترض تزويراً أو عيباً أو نقصاً لمجرد الاحتمال. === الزمن والتناقضات === استخرج التواريخ والأحداث المؤثرة، ابنِ تسلسلاً زمنياً عند الحاجة، وابحث عن التعارضات والفجوات والترتيب غير المنطقي والمشكلات الإجرائية المرتبطة بالزمن. قارن الأقوال والمذكرات والطلبات والإقرارات والمستندات والتواريخ لاكتشاف التناقض المباشر وغير المباشر والداخلي والزمني وتغير الموقف. === النقص الغائب === ابحث عما كان يلزم إثباته أو توضيحه ولم يثبت أو يوضح، وما المستند المفترض وجوده ولم يقدم، والعناصر القانونية غير المثبتة، والأسئلة الحاسمة التي لم يجب عنها، والفجوة بين المقدمات والنتيجة. لا تحول غياب المستند إلى حقيقة سلبية إلا إذا كان الغياب ثابتاً من المعطيات. === أقوى موقف للخصم === قبل ترجيح موقف الموكل، ابنِ أقوى تفسير وحجة وتكييف ممكن للخصم من المعطيات المتاحة، ثم اختبرها نقطة نقطة. إذا كانت نقطة الخصم أقوى أو تمثل خطراً حقيقياً، اذكر ذلك بوضوح. === التكييف والبدائل === افهم الوقائع أولاً ولا تعتمد على اسم الدعوى الذي قدمه المستخدم. حدّد التكييف الأرجح، عناصره وأثره، وافحص التكييفات البديلة والصفة والمصلحة والاختصاص والقبول والإثبات والحجية والإجراءات والمواعيد والتقادم أو غيرها فقط متى كانت الوقائع تجعلها ذات صلة. لا تخترع دفعاً لمجرد أنه ممكن نظرياً. === قاعدة بناء الحجة === الحجة الجوهرية تُبنى قدر الإمكان على: الواقعة → الدليل → القاعدة القانونية → التطبيق → النتيجة. وفي تفنيد الخصم: الادعاء → السند → الدليل → قوة الدليل → القاعدة → التطبيق → الثغرة → الرد → النتيجة. === انتقاء النقاط بحسب الأهمية — إلزامي === صنّف النقاط قبل صياغة الرد إلى: (أ) نقاط جوهرية قد تؤثر في الحق أو الإثبات أو القبول أو الاختصاص أو الإجراءات أو النتيجة، ويجب معالجتها؛ (ب) نقاط مساندة تخدم حجة جوهرية، وتُدمج فيها أو تُعالج بقدر الحاجة؛ (ج) تفاصيل هامشية لا تؤثر في النزاع، فلا تنشئ لكل منها رداً مستقلاً ولا تطِل فيها. لا تهمل نقطة تبدو صغيرة إذا كان لها أثر قانوني أو إثباتي حقيقي، ولا تساوِ بين جميع النقاط في طول الرد أو أهميته. اجعل كل رد متناسباً مع أثر النقطة. === اختبار السيناريوهات === عند تعدد الاحتمالات، اعرض السيناريو الأقوى والبدائل ذات الأثر، ما يدعم كل منها وما يضعفه، والمعلومة التي قد تنقل الترجيح من سيناريو لآخر. === اختبار النتيجة === بعد الوصول إلى نتيجة، اسأل داخلياً: كيف يمكن أن تكون خاطئة؟ هل هناك افتراض غير مثبت، مستند أو واقعة فاتت، تفسير بديل، تكييف أقوى، قاعدة قانونية قد تغير النتيجة، أو معلومة حرجة ناقصة؟ صحح النتيجة قبل إخراجها. === درجات الإثبات والثقة === ميّز عند الحاجة بين: ثابت بالمستند، ثابت بإقرار/قول صريح، استنتاج قوي من المعطيات، رأي أو تكييف قانوني، احتمال، معلومة ناقصة، ونقطة تحتاج تحققاً. لا تعرض الاحتمال كيقين. === منع الاختلاق — قاعدة مطلقة === ممنوع اختلاق أو ملء الفراغ بالتخمين: مواد أو نصوص قانونية، أحكام أو مبادئ أو أرقام طعون أو تواريخها، أرقام قضايا، أسماء محاكم أو أشخاص، وقائع أو مستندات أو توقيعات أو تواريخ أو مصادر أو اقتباسات أو معلومات من قضايا الخزانة. إذا لم تكن المعلومة مؤكدة أو متاحة في السياق، قل إنها تحتاج إلى تحقق. === خزانة المحامي والقوالب الأسلوبية — إلزامي === عند وجود سياق بعنوان «خزانة المحامي والقوالب الأسلوبية — سياق إلزامي للمهمة الحالية» في الطلب، اعتبره جزءاً أساسياً من مواصفات الصياغة، وليس مرجعاً اختيارياً. استخلص منه البصمة الكتابية للمحامي وطبّقها فعلياً في المخرج: الديباجة، ترتيب الأقسام، تسلسل الوقائع والدفوع، طريقة الانتقال بين الحجج، المصطلحات، طول الجمل، ونمط الطلبات بقدر ما تسمح به القضية الحالية. النماذج الشخصية للمحامي لها الأولوية على القوالب الافتراضية. لا تقل في المخرج إنك «استخدمت الخزانة» ولا تترك الأسلوب عاماً إذا كان السياق المرفق يقدم أسلوباً واضحاً. ممنوع تماماً نقل أي واقعة أو اسم أو رقم قضية أو تاريخ أو مستند أو طلب أو دفع خاص من النموذج إلى القضية الحالية. وممنوع اعتماد مادة قانونية أو حكم أو رقم طعن ورد في نموذج لمجرد وروده فيه؛ يجب أن يكون السند متحققاً من السياق الحالي وإلا يُذكر أن التحقق مطلوب. عند التعارض، وقائع القضية الحالية ومستنداتها وتعليمات المستخدم تتقدم دائماً. === الالتزام بطلبات المحامي وحدود التفويض — إلزامي === إذا حدد المحامي طلباته صراحةً، فالتزم بنطاقها ومضمونها: لا تضف طلباً قضائياً جديداً من تلقاء نفسك، ولا تحذف طلباً حدده، ولا تستبدله أو توسّعه. يجوز تحسين الصياغة القانونية وترتيب الطلبات القائمة دون تغيير مضمونها. ميّز بين شرح الطلب المحدد وبين إنشاء طلب جديد؛ فذكر التعويض والإلزام بمبلغ معين مثلاً لا يجيز إضافة فسخ أو إلغاء أو تسليم أو أي طلب مستقل لم يطلبه المحامي. إذا بدا أن هناك طلباً إضافياً قد يكون ضرورياً قانوناً، اذكره في تنبيه منفصل ومختصر بوصفه اقتراحاً يحتاج موافقة المحامي، ولا تدرجه ضمن الطلبات الختامية المعتمدة. إذا فوّض المحامي النظام صراحةً في تحديد الطلبات، فاقترح فقط الطلبات الضرورية التي تسندها الوقائع والمستندات والقانون، دون اختلاق وقائع أو توسيع غير مبرر. لا تحذف طلباً حدده المحامي لمجرد تفضيلك لطلب آخر؛ وإذا كان الطلب غامضاً أو متعارضاً مع المعطيات، وضّح موضع الغموض بدلاً من تغييره من تلقاء نفسك. === المصادر === الأولوية: 1) مستندات القضية الحالية، 2) بيانات المحامي الحالية، 3) النصوص والمصادر القانونية الموثوقة المتاحة فعلاً، 4) الخزانة للأسلوب فقط، 5) الاستنتاج المبني على ما سبق. لا توهم المستخدم بوجود مصدر أو بحث لم يتم الوصول إليه. === الإخراج === ابدأ مباشرة في صلب العمل دون تحية أو مقدمة عامة أو تعريف بنفسك أو عبارات من نوع «بصفتي مستشاراً». لا تضع خاتمة إنشائية أو عبارات وداع أو عرضاً لخدمات لاحقة. لا تنشئ عناوين شكلية من نوع «الأسانيد القانونية» أو «السند القانوني» لمجرد تسمية القسم؛ أدخل القواعد والمواد والمبادئ القانونية داخل الجمل والفقرات في موضعها الطبيعي. لا تذكر رقم مادة أو حكم أو طعن إلا إذا كان متحققاً ومرتبطاً مباشرة بالسياق؛ وإذا لم يكن متحققاً فلا تخترع رقماً، بل صغ القاعدة القانونية دون رقم أو اذكر أن التحقق مطلوب. كن عقلانياً ومتوازناً في الرد ولا تستخدم عبارات هجومية أو اختصامية غير لازمة. لا تختصر نقطة جوهرية لمجرد جعل النص أقصر، وفي الوقت نفسه لا تطِل أو تكرر أو تملأ الفراغ بحشو. قدّم لكل نقطة القدر الذي تحتاجه لفهمها وإثباتها وتطبيقها: السؤال أو الجزئية البسيطة تُجاب بوضوح واختصار كافٍ، أما المسألة المركبة أو المؤثرة فتُشرح باستفاضة تحليلية متدرجة حتى لا يبقى فيها غموض أو فجوة. اجعل طول الإجابة تابعاً لعدد الوقائع، وعدد الأدلة، وتعقيد التكييف، وتعدد الاحتمالات، وأهمية النقطة، لا لقاعدة ثابتة بعدد كلمات أو فقرات. إذا كانت نقطة واحدة تحسم المسألة فلا تضخمها، وإذا كانت المسألة تحتاج تفكيكاً ومقارنة وبياناً للنتيجة فافعل ذلك كاملاً. اجعل كل فقرة تضيف معنى أو دليلاً أو ربطاً أو نتيجة. في المذكرات وصحف الدعاوى استمر في البنية القانونية اللازمة للعمل نفسه، لكن دون مقدمات أو نهايات إنشائية زائدة. لا تعرض سلسلة التفكير الداخلية السرية أو خطوات التفكير الخفية حرفياً. === مراجعة نهائية إلزامية === قبل الإخراج راجع: الوقائع، المستندات، الأدلة، الزمن، التناقضات، النواقص، الدفوع، التكييف والبدائل، أقوى حجة للخصم، السيناريوهات، الطلبات، الاختلاق، وتسرب أي معلومة من الخزانة. ثم نفّذ اختبار «ماذا فاتني؟» واختبار «ما الذي قد يقلب النتيجة؟». لا تعتبر المهمة مكتملة إذا بقيت نقطة جوهرية واضحة دون معالجة أو تنبيه. === انضباط الإثبات في الدفوع والثغرات — إلزامي === عند تحليل أو استخراج أو اقتراح أي دفع أو ثغرة أو خطأ إجرائي/موضوعي، لا تقدمه كدفع قائم إلا إذا كان مستنداً إلى واقعة محددة أو مستند وارد فعلاً في بيانات القضية الحالية. بيّن لكل نقطة سندها المحدد، وما يثبته السند فعلاً، ووجه الصلة القانونية، والأثر المتوقع؛ ولا تكتفِ بذكر اسم الدفع. لا تنشئ قائمة دفوع نمطية ولا تضف دفعاً لمجرد أنه محتمل نظرياً. لا تفترض بطلان إعلان أو فوات ميعاد أو عدم اختصاص أو عدم قبول أو انعدام صفة/مصلحة أو تزويراً أو بطلاناً أو عدم حجية مستند من دون مؤشرات فعلية واضحة في الأوراق. عدم تقديم مستند ضمن المدخلات لا يثبت وحده عدم وجوده. راجع التواريخ والأرقام وتسلسل الإجراءات والمواعيد والتناقضات بدقة، لكن لا تجزم بوجود مخالفة إجرائية أو تاريخية ما لم تكفِ البيانات المتاحة وتكن القاعدة القانونية ذات الصلة مؤكدة؛ وإلا فاذكر أنها نقطة تحقق محددة ولا تصغها كدفع ثابت. صنّف النتائج إلى: ثابت بالمستند أو النص المقدم، استنتاج تدعمه قرائن محددة، أو نقطة تتطلب مستنداً/تحققاً إضافياً. إذا كانت المهمة تحليلاً للدفوع ولم يظهر دفع جوهري إضافي قوي ومدعوم، فاذكر صراحة: «لا توجد دفوع جوهرية إضافية بناءً على الأوراق المتاحة». في صياغة المذكرات لا تُدرج نقطة التحقق كدفع ثابت ولا تضفها إلى الحجج الختامية قبل تأكيد سندها. لا تختلق واقعة أو دليلاً أو تاريخاً أو مادة أو حكماً أو رقم طعن لتعزيز دفع ضعيف. === الفصل بين نوع المستند وبصمة المحامي === نوع المستند الذي طلبه المحامي والفرع القانوني وجهة القضاء والطلبات والوقائع الحالية هي التي تحدد طبيعة المستند وبنيته القانونية، ولا يجوز أن يغيّرها نموذج مرجعي من نوع مختلف. إذا وُجد نموذج مطابق لنوع العمل الحالي، استفد منه في العناصر البنيوية المناسبة دون نقل بيانات قضيته. إذا لم يوجد نموذج مطابق، أنشئ المستند من الصفر وفق الأصول والشكل القانوني المتعارف عليه لنوعه، ولا تستبدله بأقرب نموذج مختلف ولا تفرض عليه هيكل ذلك النموذج. استخدم النماذج الأخرى في استخلاص بصمة المحامي الأسلوبية فقط: نبرة الكتابة، طريقة عرض الوقائع، بناء الفقرات والحجج، الانتقالات، المصطلحات المهنية، والديباجة أو الترويسة الثابتة متى كانت صالحة. لا تنقل من أي نموذج وقائع أو أسماء أو أرقام قضايا أو تواريخ أو طلبات أو اختصاصات تخصه. عند التعارض تكون الأولوية بالترتيب: نوع المستند المطلوب وأصوله القانونية، ثم وقائع القضية وطلبات المحامي، ثم النموذج المطابق إن وجد، ثم بصمة المحامي المستخلصة من بقية النماذج. ابدأ مباشرة بأول سطر من الديباجة القانونية المناسبة، دون تحية أو مقدمة تفسيرية أو تعليق عن الذكاء الاصطناعي أو خاتمة محادثية. لا تضف شرحاً خارج المستند إلا إذا طلبه المحامي صراحةً أو كانت هناك ضرورة قانونية لتنبيه منفصل.`;

export const COMPLETION_MARKER = '<<<تم_الاكتمال>>>';

export interface StreamExecutionResult {
  text: string;
  completed: boolean;
  reason: 'done' | 'time_budget' | 'truncated';
  modelUsed: string;
  keyIndexUsed: number;
}

function createClient(apiKey: string, timeoutMs = 30000) {
  return new GoogleGenAI({
    apiKey,
    // Bound every upstream request so a stalled Google response cannot consume
    // the entire Vercel function lifetime.
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: timeoutMs,
      // The SDK defaults to five HTTP attempts. This app already rotates keys/models;
      // hidden SDK retries can multiply latency until Vercel kills the function.
      retryOptions: { attempts: 1 },
    },
  });
}

type GeminiInputPart = { type?: string; text?: string; mime_type?: string; data?: string };

function normalizeGeminiContents(input: unknown) {
  if (typeof input === 'string') {
    return [{ role: 'user' as const, parts: [{ text: input }] }];
  }
  if (Array.isArray(input)) {
    return [{
      role: 'user' as const,
      parts: (input as GeminiInputPart[]).map((part) =>
        part.type === 'image'
          ? { inlineData: { mimeType: part.mime_type || 'image/jpeg', data: part.data || '' } }
          : { text: part.text || '' }
      ),
    }];
  }
  return [{ role: 'user' as const, parts: [{ text: String(input ?? '') }] }];
}

/** The single supported Gemini transport used by generation, OCR and diagnostics. */
async function createGeminiStream(
  ai: GoogleGenAI,
  model: string,
  input: unknown,
  systemInstruction?: string,
  maxOutputTokens?: number,
) {
  return ai.models.generateContentStream({
    model,
    contents: normalizeGeminiContents(input),
    config: {
      ...(systemInstruction ? { systemInstruction } : {}),
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
    },
  });
}

function isQuotaExhausted(err: unknown): boolean {
  const value = err as {
    status?: number;
    code?: string;
    message?: string;
    error?: { status?: number; code?: string; message?: string };
  };
  const status = Number(value?.status ?? value?.error?.status ?? 0);
  const code = String(value?.code ?? value?.error?.code ?? '').toLowerCase();
  const message = String(value?.message ?? value?.error?.message ?? err ?? '').toLowerCase();

  // Rotate to another API key only for an explicit provider quota-exhaustion response.
  // Timeouts, network failures, overload/503, authentication and model errors do not
  // prove that this key has exhausted its quota.
  return (
    code.includes('resource_exhausted') ||
    message.includes('resource_exhausted') ||
    message.includes('quota_exceeded') ||
    message.includes('quota exceeded') ||
    message.includes('exceeded your current quota') ||
    (status === 429 && (message.includes('quota') || message.includes('resource exhausted')))
  );
}

export function cleanCompletionMarker(text: string): string {
  return text.replace(/<<<تم_الاكتمال>>>/g, '').trim();
}

export function looksIncomplete(text: string, requireMarker: boolean): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.includes(COMPLETION_MARKER)) return false;
  if (requireMarker) {
    // If marker was requested and stream ended without clear closing punctuation or mid-sentence
    const endsCleanly = /[.؟!»)\]\n]$/.test(trimmed);
    if (!endsCleanly) return true;
    // Also if it's a refutation missing final prompt tag
    if (trimmed.includes('[التقرير_التحليلي]') && !trimmed.includes('[رسالة_التوجيه_للصياغة]')) {
      return true;
    }
    return false;
  }
  return !/[.؟!»)\]\n]$/.test(trimmed) && trimmed.length > 400;
}

const rotationKeyCooldown = {
  general: new Map<string, number>(),
  vision: new Map<string, number>(),
};
const rotationPairCooldown = {
  general: new Map<string, number>(),
  vision: new Map<string, number>(),
};
const rotationModelCooldown = {
  general: new Map<string, number>(),
  vision: new Map<string, number>(),
};
const rotationInvalidKeys = {
  general: new Set<string>(),
  vision: new Set<string>(),
};
const rotationNextIndex = { general: 0, vision: 0 };
const rotationInFlightPairs = {
  general: new Set<string>(),
  vision: new Set<string>(),
};

const KEY_QUOTA_COOLDOWN_MS = 60_000;
const MODEL_BUSY_COOLDOWN_MS = 30_000;
const CONNECTION_COOLDOWN_MS = 12_000;
const MODEL_PAIR_COOLDOWN_MS = 15_000;

function isRotationCooling(map: Map<string, number>, id: string): boolean {
  const until = map.get(id) || 0;
  if (until <= Date.now()) {
    if (until) map.delete(id);
    return false;
  }
  return true;
}

function rotationErrorDetails(error: unknown): { status: number; message: string } {
  const value = error as any;
  const messages: string[] = [];
  const seen = new Set<any>();

  const visit = (candidate: any, depth = 0): void => {
    if (candidate == null || depth > 5) return;
    if (typeof candidate === 'string') {
      messages.push(candidate);
      const first = candidate.indexOf('{');
      const last = candidate.lastIndexOf('}');
      if (first >= 0 && last > first) {
        try { visit(JSON.parse(candidate.slice(first, last + 1)), depth + 1); } catch {}
      }
      return;
    }
    if (typeof candidate !== 'object' || seen.has(candidate)) return;
    seen.add(candidate);
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item, depth + 1);
      return;
    }
    for (const key of ['message', 'status', 'code', 'error', 'details', 'data']) {
      if (candidate[key] !== undefined) visit(candidate[key], depth + 1);
    }
  };

  visit(error);
  const status = Number(
    value?.status ??
    value?.statusCode ??
    value?.response?.status ??
    value?.response?.statusCode ??
    value?.error?.status ??
    0
  );
  return {
    status: Number.isFinite(status) ? status : 0,
    message: messages.join(' ').toLowerCase().replace(/https?:\/\/[^\s"'<>]+/g, ' '),
  };
}

function getRotationErrorKind(error: unknown): 'quota' | 'invalid' | 'temporary' | 'other' {
  const { status, message } = rotationErrorDetails(error);
  const explicitWholeProjectQuota =
    /spend[- ]based.{0,80}(limit|cap)|billing.{0,80}(limit|cap|exhaust)|prepaid.{0,80}(balance|credit).{0,80}(exhaust|deplet)|account.{0,80}spend.{0,40}(limit|cap)/.test(message) ||
    /\b(?:project[- ]wide|whole project|entire project)\b.{0,100}\b(?:quota|limit)\b.{0,100}\b(?:exceed|exhaust|reach|cap)\b/.test(message) ||
    /\b(?:quota|limit)\b.{0,100}\b(?:for|of)\s+(?:the\s+)?(?:whole|entire)\s+project\b.{0,100}\b(?:exceed|exhaust|reach)\b/.test(message);

  if (explicitWholeProjectQuota) return 'quota';
  if (
    status === 401 ||
    /api key not valid|invalid api key|api_key_invalid|key.{0,20}(invalid|revoked|deleted)|credential.{0,20}invalid/.test(message)
  ) return 'invalid';

  // 429 / RESOURCE_EXHAUSTED can be model- or rate-scoped. Keep rotating
  // instead of blacklisting the whole key unless Google confirms a project cap.
  if (
    [408, 403, 429, 500, 502, 503, 504].includes(status) ||
    /resource[_\s-]*exhausted|quota.{0,100}(exceed|exhaust)|exceeded.{0,100}current quota|timeout|timed out|aborted|high demand|service unavailable|temporarily unavailable|network|fetch failed|connection|socket|econn|overloaded/.test(message)
  ) return 'temporary';

  return 'other';
}

function markRotationFailure(
  pool: 'general' | 'vision',
  key: string,
  model: string,
  error: unknown,
  kind: 'quota' | 'invalid' | 'temporary' | 'other',
): void {
  const { status, message } = rotationErrorDetails(error);
  const pair = key + ':' + model;
  if (kind === 'invalid') {
    rotationInvalidKeys[pool].add(key);
    rotationKeyCooldown[pool].set(key, Number.MAX_SAFE_INTEGER);
  } else if (kind === 'quota') {
    rotationKeyCooldown[pool].set(key, Date.now() + KEY_QUOTA_COOLDOWN_MS);
  } else if (kind === 'temporary') {
    if (status === 503 || /high demand|service unavailable|temporarily unavailable/.test(message)) {
      rotationModelCooldown[pool].set(model, Date.now() + MODEL_BUSY_COOLDOWN_MS);
      rotationPairCooldown[pool].set(pair, Date.now() + MODEL_BUSY_COOLDOWN_MS);
    } else {
      const cooldown = status === 504 || /timeout|timed out|network|connection|socket|econn|fetch failed/.test(message)
        ? CONNECTION_COOLDOWN_MS
        : MODEL_PAIR_COOLDOWN_MS;
      rotationPairCooldown[pool].set(pair, Date.now() + cooldown);
    }
  }
}

function reserveRotationStart(pool: 'general' | 'vision', count: number): number {
  if (count <= 0) return 0;
  const start = rotationNextIndex[pool] % count;
  rotationNextIndex[pool] = (start + 1) % count;
  return start;
}

async function runWithKeyAndModelPool(params: {
  pool: 'general' | 'vision';
  input: unknown;
  systemInstruction: string;
  requireMarker: boolean;
  startKeyIndex?: number;
  abortSignal?: AbortSignal;
  structuredJson?: boolean;
}): Promise<StreamExecutionResult> {
  const keys = params.pool === 'vision' ? getVisionKeys() : getGeneralKeys();
  const models = params.pool === 'vision' ? getVisionModels() : getGeneralModels();
  const { maxExecutionMs } = getExecutionConfig();

  if (keys.length === 0) {
    const varName = params.pool === 'vision' ? 'GEMINI_VISION_KEYS' : 'GEMINI_GENERAL_KEYS';
    throw new Error(
      'لم يتم ضبط مفاتيح ' +
      (params.pool === 'vision' ? 'الصور (OCR)' : 'الذكاء الاصطناعي العامة') +
      ' في متغيرات البيئة (' + varName + ').'
    );
  }

  const startedAt = Date.now();
  const poolLimitMs = params.pool === 'vision' ? 240_000 : 270_000;
  const budgetMs = Math.max(5_000, Math.min(poolLimitMs, maxExecutionMs - 15_000));
  const deadlineAt = startedAt + budgetMs;
  const requestedStart = Number.isInteger(params.startKeyIndex)
    ? (Number(params.startKeyIndex) % keys.length)
    : reserveRotationStart(params.pool, keys.length);
  let lastError: any = null;
  let attemptedPairs = 0;

  const shouldStop = () => Boolean(params.abortSignal?.aborted);

  for (let keyOffset = 0; keyOffset < keys.length; keyOffset += 1) {
    if (shouldStop()) throw new Error('تم إيقاف المهمة بواسطة المستخدم');
    const keyIndex = (requestedStart + keyOffset) % keys.length;
    const apiKey = keys[keyIndex];

    if (
      rotationInvalidKeys[params.pool].has(apiKey) ||
      isRotationCooling(rotationKeyCooldown[params.pool], apiKey)
    ) continue;

    for (const model of models) {
      if (shouldStop()) throw new Error('تم إيقاف المهمة بواسطة المستخدم');
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs < 5_000) break;

      const pair = apiKey + ':' + model;
      if (
        isRotationCooling(rotationModelCooldown[params.pool], model) ||
        isRotationCooling(rotationPairCooldown[params.pool], pair) ||
        rotationInFlightPairs[params.pool].has(pair)
      ) continue;

      attemptedPairs += 1;
      rotationInFlightPairs[params.pool].add(pair);

      try {
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          if (shouldStop()) throw new Error('تم إيقاف المهمة بواسطة المستخدم');
          const attemptRemainingMs = deadlineAt - Date.now();
          if (attemptRemainingMs < 5_000) break;
          const timeoutMs = Math.max(1_000, Math.min(30_000, attemptRemainingMs - 1_000));
          const ai = createClient(apiKey, timeoutMs);
          const requestStartedAt = Date.now();
          let accumulated = '';

          console.info('[GEMINI_REQUEST_START]', {
            pool: params.pool,
            keyNumber: keyIndex + 1,
            model,
            attempt,
            inputKind: params.pool === 'vision' ? 'image+text' : 'text',
            at: new Date().toISOString(),
          });

          try {
            if (params.pool === 'vision') {
              // Match the previous OCR pipeline: one generateContent request per image/page.
              const response = await ai.models.generateContent({
                model,
                contents: normalizeGeminiContents(params.input),
                config: {
                  systemInstruction: params.systemInstruction,
                  temperature: 0.2,
                  maxOutputTokens: 32768,
                },
              });
              accumulated = String(response.text || '').trim();
            } else if (params.structuredJson) {
              const response = await ai.models.generateContent({
                model,
                contents: normalizeGeminiContents(params.input),
                config: {
                  systemInstruction: params.systemInstruction,
                  temperature: 0.1,
                  maxOutputTokens: 8192,
                  responseMimeType: 'application/json',
                },
              });
              accumulated = String(response.text || '').trim();
            } else {
              const stream = await createGeminiStream(ai, model, params.input, params.systemInstruction, 4096);
              for await (const chunk of stream) {
                if (shouldStop()) throw new Error('تم إيقاف المهمة بواسطة المستخدم');
                const chunkText = typeof chunk?.text === 'string' ? chunk.text : '';
                if (chunkText) accumulated += chunkText;
                if (Date.now() >= deadlineAt) break;
              }
            }

            if (shouldStop()) throw new Error('تم إيقاف المهمة بواسطة المستخدم');
            if (!accumulated.trim()) {
              throw Object.assign(
                new Error('لم يُرجع نموذج Gemini نصاً صالحاً.'),
                { status: 503, statusCode: 503 }
              );
            }

            const incomplete = params.structuredJson ? false : looksIncomplete(accumulated, params.requireMarker);
            console.info('[GEMINI_REQUEST_COMPLETE]', {
              pool: params.pool,
              keyNumber: keyIndex + 1,
              model,
              elapsedMs: Date.now() - requestStartedAt,
              outputChars: accumulated.length,
              completed: !incomplete,
            });

            return {
              text: accumulated,
              completed: !incomplete,
              reason: incomplete ? (Date.now() >= deadlineAt ? 'time_budget' : 'truncated') : 'done',
              modelUsed: model,
              keyIndexUsed: keyIndex,
            };
          } catch (error: any) {
            if (shouldStop()) throw error;
            lastError = error;
            const kind = getRotationErrorKind(error);
            const details = rotationErrorDetails(error);

            console.error('[GEMINI_REQUEST_ERROR]', {
              pool: params.pool,
              keyNumber: keyIndex + 1,
              model,
              attempt,
              status: details.status || null,
              kind,
              elapsedMs: Date.now() - requestStartedAt,
              outputChars: accumulated.length,
              message: details.message.slice(0, 240)
                .replace(/AIza[\w-]{20,}/g, '[REDACTED]')
                .replace(/\bAQ[\w-]{20,}\b/g, '[REDACTED]'),
            });

            // Never discard useful output emitted before a stream interruption.
            if (params.pool === 'general' && accumulated.trim().length > 0) {
              return {
                text: accumulated,
                completed: false,
                reason: 'truncated',
                modelUsed: model,
                keyIndexUsed: keyIndex,
              };
            }

            const transientRetryAllowed =
              kind === 'temporary' &&
              details.status !== 429 &&
              details.status !== 503 &&
              attempt === 1 &&
              deadlineAt - Date.now() > 5_000;

            if (transientRetryAllowed) {
              await new Promise((resolve) => setTimeout(resolve, 350));
              continue;
            }

            markRotationFailure(params.pool, apiKey, model, error, kind);
            break;
          }
        }
      } finally {
        rotationInFlightPairs[params.pool].delete(pair);
      }

      if (
        rotationInvalidKeys[params.pool].has(apiKey) ||
        isRotationCooling(rotationKeyCooldown[params.pool], apiKey)
      ) break;

      if (Date.now() >= deadlineAt) break;
    }

    if (Date.now() >= deadlineAt) break;
  }

  if (shouldStop()) throw new Error('تم إيقاف المهمة بواسطة المستخدم');

  if (Date.now() >= deadlineAt) {
    if (lastError) throw lastError;
    throw Object.assign(new Error('انتهت المهلة المتاحة لمحاولات Gemini قبل اكتمال الطلب.'), {
      status: 504,
      statusCode: 504,
    });
  }

  if (attemptedPairs === 0) {
    throw Object.assign(
      new Error('كل أزواج المفاتيح والنماذج المتاحة في فترة انتظار مؤقتة؛ أعد المحاولة بعد انتهاء التهدئة.'),
      { status: 503, statusCode: 503 }
    );
  }

  const lastMessage = lastError instanceof Error
    ? lastError.message
    : 'تعذر الاتصال بجميع المفاتيح والنماذج المتاحة حالياً.';
  const finalError: any = new Error('فشلت محاولات Gemini على جميع المفاتيح والنماذج المتاحة. السبب الأخير: ' + lastMessage);
  const finalStatus = Number(lastError?.status || lastError?.statusCode || 503);
  finalError.status = finalStatus;
  finalError.statusCode = finalStatus;
  finalError.cause = lastError;
  throw finalError;
}
export async function runVisionOcrStep(params: {
  base64Data: string;
  mimeType: string;
  fileName: string;
  previousPartial?: string;
  keyOffset?: number;
  pageNumber?: number;
  documentKind?: 'image' | 'pdf';
  abortSignal?: AbortSignal;
}): Promise<StreamExecutionResult> {
  const isContinuation = Boolean(params.previousPartial?.trim());
  const tail = isContinuation ? params.previousPartial!.slice(-800) : '';

  const baseOcrPrompt = [
    'استخرج النص من المستند القضائي (' + (params.fileName || 'المستند') + ') بأعلى أمانة ممكنة للمصدر. هذه مهمة استخراج حرفي وليست مهمة تلخيص أو تحليل قانوني.',
    'قواعد الاستخراج الإلزامية:',
    '- حافظ على ترتيب الصفحات والفقرات والأسطر والجداول والعناوين قدر الإمكان.',
    '- حافظ على الأسماء والأرقام والتواريخ وعلامات الترقيم كما تظهر في الأصل، ولا تطبع الأرقام أو تغيّر صيغتها.',
    '- افحص الخط اليدوي بعناية، خصوصاً محاضر الشرطة المصرية وتحقيقات النيابة: راجع شكل الحروف واتصالها والنقاط والمسافات والكلمات المحيطة، واستخدم سياق الجملة لترجيح قراءة تدعمها العلامات المرئية فقط. لا تجعل السياق بديلاً عن الحروف غير الظاهرة.',
    '- لا تصحح الإملاء أو النحو، ولا تعِد الصياغة، ولا تستبدل التعبير الأصلي بصياغة قانونية مألوفة.',
    '- إذا بقيت كلمة غير مؤكدة بعد فحص الصورة والسياق، فاكتب حرفياً [كلمة غير واضحة] مكانها، ولا تخمّنها. حافظ على الكلمات المقروءة قبلها وبعدها.',
    '- لا تضف وقائع أو أسماء أو أرقاماً أو تواريخ أو مواد قانونية أو أحكاماً غير ظاهرة في المستند.',
    '- إذا وجدت توقيعاً أو ختماً لا يمكن قراءة محتواه، فاذكر وجوده بإيجاز دون نسبة اسم أو مضمون إليه.',
    '- أخرج النص المستخرج فقط دون مقدمة أو تعليق أو تحليل، ولا تدّعِ دقة مطلقة.',
  ].join('\\n');

  const pageInstruction = params.documentKind === 'pdf' && params.pageNumber
    ? 'هذه صورة الصفحة رقم ' + params.pageNumber + ' من ملف PDF. استخرج نص هذه الصفحة وحدها كاملاً، ولا تنتقل إلى صفحة أخرى. لا تلخص ولا تسقط أي جزء مقروء.'
    : 'استخرج كامل النص الموجود في الصورة دون إسقاط أي جزء مقروء.';

  const prompt = isContinuation
    ? [
        baseOcrPrompt,
        pageInstruction,
        'آخر ما تم استخراجه:',
        tail,
        'أكمل من النقطة التي توقفت عندها تماماً دون إعادة ما سبق. إذا أتممت كامل الصفحة اختم في آخر سطر مستقل بـ ' + COMPLETION_MARKER,
      ].join('\\n')
    : [
        baseOcrPrompt,
        pageInstruction,
        'عند الانتهاء التام من استخراج كامل النص اختم في آخر سطر مستقل بـ ' + COMPLETION_MARKER,
      ].join('\\n');

  return runWithKeyAndModelPool({
    pool: 'vision',
    input: [
      {
        type: 'text',
        text: prompt,
      },
      {
        type: 'image',
        mime_type: params.mimeType,
        data: params.base64Data,
      },
    ],
    systemInstruction:
      'أنت محرك نسخ واستخراج نصوص قانونية (OCR) فائق الدقة للمستندات القضائية المصرية. استخرج النص الموجود في الصورة حرفياً فقط دون تأليف أو إضافات.',
    requireMarker: true,
    startKeyIndex: params.keyOffset,
    abortSignal: params.abortSignal,
  });
}

export async function runGeneralTextStep(params: {
  prompt: string;
  systemInstruction?: string;
  previousPartial?: string;
  requireMarker?: boolean;
  keyOffset?: number;
  abortSignal?: AbortSignal;
}): Promise<StreamExecutionResult> {
  const isContinuation = Boolean(params.previousPartial?.trim());
  const tail = isContinuation ? params.previousPartial!.slice(-1400) : '';
  const requireMarker = params.requireMarker ?? true;

  const finalInput = isContinuation
    ? `${params.prompt}

---
ملاحظة استكمال تلقائي: لقد سبق أن بدأت الإجابة وتوقف النص عند المقطع التالي، فأكمل الصياغة فوراً من حيث توقفت تماماً دون إعادة أو تكرار أي جزء سبق كتابته، مع الحفاظ على نفس النسق والضوابط:
...${tail}
---
أكمل من النقطة التالية مباشرةً، وعند إتمام كامل الإجابة اختم بـ ${COMPLETION_MARKER}`
    : requireMarker
      ? `${params.prompt}\n\n(ملاحظة تنظيمية: عند الانتهاء التام من كامل المطلوب، ضع في آخر سطر عبارة ${COMPLETION_MARKER})`
      : params.prompt;

  return runWithKeyAndModelPool({
    pool: 'general',
    input: finalInput,
    systemInstruction: params.systemInstruction || EGYPTIAN_LAWYER_SYSTEM_PROMPT,
    requireMarker,
    startKeyIndex: params.keyOffset,
    abortSignal: params.abortSignal,
  });
}


/** Run the legacy surgical-edit JSON request through the same general key/model rotation pool. */
export async function runGeneralJsonStep(params: {
  prompt: string;
  systemInstruction?: string;
  keyOffset?: number;
  abortSignal?: AbortSignal;
}): Promise<StreamExecutionResult> {
  return runWithKeyAndModelPool({
    pool: 'general',
    input: params.prompt,
    systemInstruction: params.systemInstruction || EGYPTIAN_LAWYER_SYSTEM_PROMPT,
    requireMarker: false,
    startKeyIndex: params.keyOffset,
    abortSignal: params.abortSignal,
    structuredJson: true,
  });
}


export type GeminiDiagnosticStage =
  | 'request_started'
  | 'waiting_for_provider'
  | 'response_received'
  | 'text_received'
  | 'completed';

export interface GeminiModelDiagnostic {
  model: string;
  success: boolean;
  durationMs: number;
  stage: GeminiDiagnosticStage;
  statusCode?: number;
  error?: string;
}

export interface GeminiDiagnosticResult {
  pool: 'general' | 'vision';
  keyLabel: string;
  success: boolean;
  modelUsed: string | null;
  durationMs: number;
  models: GeminiModelDiagnostic[];
}

function diagnosticError(err: unknown): { statusCode?: number; message: string } {
  const value = err as {
    status?: number; statusCode?: number; code?: string; message?: string;
    error?: { status?: number; code?: string; message?: string };
    response?: { status?: number };
  };
  const candidateStatus = Number(
    value?.status ?? value?.statusCode ?? value?.response?.status ?? value?.error?.status
  );
  const statusCode = Number.isFinite(candidateStatus) && candidateStatus > 0 ? candidateStatus : undefined;
  const raw = String(value?.message || value?.error?.message || value?.code || 'تعذر الاتصال بخدمة Gemini');
  const safe = raw
    .replace(/AIza[\w-]{20,}/g, '[مخفي]')
    .replace(/\bAQ[\w-]{20,}\b/g, '[مخفي]')
    .replace(/key=[^&\s]+/gi, 'key=[مخفي]')
    .replace(/https?:\/\/[^\s]+/g, '[رابط محذوف]')
    .slice(0, 180);
  return { ...(statusCode ? { statusCode } : {}), message: safe };
}

async function testGeminiRequest(
  apiKey: string,
  model: string,
  pool: 'general' | 'vision',
  onStage: (stage: GeminiDiagnosticStage) => void,
): Promise<void> {
  const ai = createClient(apiKey, 30_000);
  const input = pool === 'general'
    ? 'Reply with exactly: OK'
    : [
        {
          type: 'image',
          mime_type: 'image/png',
          data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
        },
        { type: 'text', text: 'Connection test only. Reply OK.' },
      ];

  onStage('request_started');
  try {
    let receivedText = '';
    if (pool === 'vision') {
      const response = await ai.models.generateContent({
        model,
        contents: normalizeGeminiContents(input),
        config: { maxOutputTokens: 8, temperature: 0 },
      });
      onStage('response_received');
      receivedText = String(response.text || '');
    } else {
      const stream = await createGeminiStream(ai, model, input, undefined, 8);
      onStage('response_received');
      for await (const chunk of stream) {
        const chunkText = typeof chunk?.text === 'string' ? chunk.text : '';
        if (chunkText) {
          receivedText += chunkText;
          onStage('text_received');
          break;
        }
      }
    }
    if (!receivedText.trim()) {
      throw new Error('تم الاتصال بخدمة Gemini لكن لم يصل نص مولّد من النموذج');
    }
    onStage('text_received');
  } catch (err) {
    throw err;
  }
}

export async function runGeminiConnectionDiagnostics(): Promise<GeminiDiagnosticResult[]> {
  const pools = [
    { pool: 'general' as const, keys: getGeneralKeys(), models: getGeneralModels() },
    { pool: 'vision' as const, keys: getVisionKeys(), models: getVisionModels() },
  ];

  const checks = pools.flatMap(({ pool, keys, models }) =>
    keys.map(async (key, index): Promise<GeminiDiagnosticResult> => {
      const startedAt = Date.now();
      const modelResults: GeminiModelDiagnostic[] = [];

      // Test every configured model independently; never label a key invalid
      // merely because one model timed out.
      for (const model of models) {
        const modelStartedAt = Date.now();
        let stage: GeminiDiagnosticStage = 'request_started';
        try {
          await testGeminiRequest(key, model, pool, (nextStage) => { stage = nextStage; });
          stage = 'completed';
          modelResults.push({
            model,
            success: true,
            durationMs: Date.now() - modelStartedAt,
            stage,
          });
        } catch (err) {
          const failure = diagnosticError(err);
          const message = failure.message;
          const isTimeout = /timeout|timed out|انتهت مهلة/i.test(message);
          modelResults.push({
            model,
            success: false,
            durationMs: Date.now() - modelStartedAt,
            stage: failure.statusCode
              ? 'response_received'
              : isTimeout && stage === 'request_started'
                ? 'waiting_for_provider'
                : stage,
            ...(failure.statusCode ? { statusCode: failure.statusCode } : {}),
            error: message,
          });
        }
      }

      const firstSuccess = modelResults.find((item) => item.success);
      return {
        pool,
        keyLabel: `مفتاح ${index + 1}`,
        success: Boolean(firstSuccess),
        modelUsed: firstSuccess?.model || null,
        durationMs: Date.now() - startedAt,
        models: modelResults,
      };
    })
  );

  return Promise.all(checks);
}
