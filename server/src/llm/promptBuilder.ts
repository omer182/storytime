import { Tale } from '../data/tales';
import { Category, LLMPrompt, StoryFigureEntry, StoryLength } from '../types';

const CATEGORY_LABELS: Record<Category, string> = {
  character: 'דמויות',
  location: 'מקומות',
  mood: 'מצבי רוח',
  object: 'חפצים',
};

interface LengthSpec {
  pages: number;
  // which pages are the beginning, the middle and the end
  parts: [string, string, string];
}

// A story is a picture book: a fixed number of pages, each one a small scene of a few short
// sentences. Counting pages is something the models do reliably, unlike counting words.
const LENGTH_SPEC: Record<StoryLength, LengthSpec> = {
  short: { pages: 6, parts: ['1', '2-4', '5-6'] },
  medium: { pages: 9, parts: ['1-2', '3-6', '7-9'] },
  long: { pages: 13, parts: ['1-3', '4-9', '10-13'] },
};

const PAGE_WORDS = { range: '25-40', min: 20, max: 45 };

// Hebrew costs roughly 4-6 tokens a word across these models. The length is steered by the
// prompt; this only stops a story being truncated.
const LENGTH_MAX_TOKENS: Record<StoryLength, number> = {
  short: 2500,
  medium: 5000,
  long: 8000,
};

// Some books are told, others are talked. Left alone the models make every page a conversation, so
// the way of telling is decided here, and most stories are told.
const TELLING = {
  told: `- הפעם הסיפור מסופר: מספר שמספר מה קרה, מה הדמויות עשו, מה הן חשבו ומה הן הרגישו. לכל היותר שלושה משפטי דיבור קצרים בכל הסיפור, רק ברגעים הכי חשובים. ברוב העמודים אף אחד לא מדבר.`,
  mixed: `- הפעם יש גם סיפור וגם קצת דיבור: בערך בחצי מהעמודים יש משפט או שניים של דיבור קצר, ובשאר המספר מספר מה קורה. אף עמוד הוא לא רק דיאלוג.`,
};
export type Telling = keyof typeof TELLING;

// The craft rules every story follows - distilled from how published Hebrew picture books are written
function craftRules(telling: Telling): string {
  return `מספר ודיבור:
${TELLING[telling]}
- אחרי דיבור כתוב "אמר", "אמרה", "שאל", "צעק" או "לחשה". לא "השיב", לא "הפטיר", לא "קרא בהתרגשות". תמיד ברור מי מדבר.
- לכל דמות תכונה אחת שמשפיעה על מה שקורה.
- בהזכרה הראשונה אמור מה הדמות (למשל "טלי האוגרת", "הדרקון ניצוץ"). אחרי זה קרא לה בשם קצר, ואל תחזור על התיאור שלה. דמות שכבר יש לה שם מוכר נשארת בשם הזה.
- קבע לכל דמות מין דקדוקי אחד (זכר או נקבה), והשתמש בו בעקביות מוחלטת בכל פועל, שם תואר וכינוי, כולל בדיאלוג שהדמות אומרת על עצמה.
- מצב הרוח שסופק הוא הרגש שהסיפור עובר דרכו: הראה אותו במה שקורה.
- מותר משפט קצר שחוזר כמה פעמים, רק אם הוא מתאים לעלילה בכל פעם מחדש. לא חובה.

עמודים - חובה:
- כל עמוד הוא סצנה קטנה אחת: ${PAGE_WORDS.range} מילים, לא פחות מ-${PAGE_WORDS.min} ולא יותר מ-${PAGE_WORDS.max}.
- בכל עמוד קורה משהו שאפשר לצייר. כל עמוד שונה מקודמו במקום, בפעולה או במי שנמצא בו.
- סוף עמוד גורם לרצות לדעת מה קורה אחר כך.

שפה:
- עברית ישראלית מדוברת, חמה ותקינה. כל המילים הן מילים שילד בן חמש שומע כל יום, חוץ ממילה מיוחדת אחת או שתיים בכל הסיפור (פועל מדויק, צליל מצחיק).
- רוב המשפטים 5-11 מילים. אף משפט לא ארוך מ-15 מילים. רעיון אחד במשפט. חבר משפטים במילים שמסבירות: כי, אבל, אז, לכן, עד ש-, אחר כך. לא רצף של משפטים קטועים.
- לכל היותר תואר אחד ליד שם עצם, ואף פעם לא שני תארים יחד ("קטן ומתוק", "רך וחמים"). דימוי ("כמו...") לכל היותר אחד בכל הסיפור.
- אל תתאר את מה שהציור כבר מראה: צבעים, בגדים, איך נראים החדר, השמיים או האור.
- זמן עבר לאורך כל הסיפור, חוץ מבדיבור.
- לא "אשר" אלא "ש-"; לא "כאשר" אלא "כש-"; לא "לפתע" ולא "הנה" (מחק, או "פתאום" פעם אחת לכל היותר); לא "אולם" או "אך" אלא "אבל"; לא "על מנת" אלא "כדי"; לא "ביתו", "אמה", "חברו" אלא "הבית שלו", "אמא שלה", "החבר שלו"; לא "הביט" או "התבונן" אלא "הסתכל"; לא "נטל" אלא "לקח"; לא "פסע" אלא "הלך"; לא "השיב" אלא "ענה"; לא "בסופו של דבר" אלא "בסוף"; לא "עליו ל-" אלא "הוא צריך ל-".
- בלי סביל ("נלקח", "הובא"), בלי "לא רק... אלא גם", ובלי ביטויים מתורגמים מאנגלית ("זה עשה אותו שמח").
- מותרות מילות צליל (בום, פוף, שששש, טראח) וקריאות ("וואו", "אוף"), במידה.
- דוגמה לכיוון בלבד - אל תשתמש בשמות או בתוכן שלה:
  לא כך: "בבוקר שטוף שמש זהובה, בחדר קטן ומלא צעצועים צבעוניים, ישבה הארנבת הקטנה והמתוקה וחשה תחושה עמוקה של עצב."
  אלא כך: "דובי רצה את הכדור, אבל הכדור היה למעלה, על הארון. הוא קפץ פעם אחת ולא הגיע. אז הוא הביא כיסא, כי מכיסא מגיעים גבוה יותר."

בטוח וחיובי, בלי פחד אמיתי, בלי סכנה ובלי אלימות. מותר קושי, אכזבה, מבוכה ושטויות מצחיקות - הם מה שהופך סיפור למעניין.`;
}

const ROLE =
  'אתה מספר סיפורים לילדים בני 4-7, בספר מאויר שהורה מקריא בקול לפני השינה. הסיפורים שלך עוסקים בדברים שילדים פוגשים בחיים שלהם: חברים, משפחה, פחד, כעס, ויתור, אמת, ניסיון וטעות. הילד מבין כל מה שקורה, מזדהה עם הגיבור, ולוקח איתו דבר אחד לחיים.';

function structureRules([start, middle, end]: LengthSpec['parts']): string {
  return `- תקבל שלד של עלילה. בנה עליו את הסיפור: אותה בעיה, אותו מהלך ואותו היפוך בסוף. חלק את התפקידים בין הדמויות שסופקו לפי מה שמתאים לאופי שלהן, והתאם את הפרטים למקום ולחפצים. אם השלד הוא של משל מוכר, אל תזכיר את שמו.
- התחלה (עמודים ${start}): מי הגיבור, איפה הוא, מה הוא רוצה ולמה זה חשוב לו. ואז מתעוררת הבעיה. מותר לפתוח כמו אגדה.
- אמצע (עמודים ${middle}): מה הגיבור עושה בגלל הבעיה ומה קורה מזה. הדברים מתקדמים או מסתבכים מעמוד לעמוד, עד הרגע שבו משהו משתנה.
- סוף (עמודים ${end}): הבעיה נפתרת בגלל משהו שהדמויות עשו או הבינו, ורואים מה השתנה מאז ההתחלה. העמוד האחרון רגוע ומתאים לפני השינה. ההרפתקה לא מתבררת כחלום.

היגיון - חובה:
- כל עמוד קורה בגלל העמוד שלפניו. אפשר לחבר בין כל שני עמודים ב"לכן" או ב"אבל", ולא רק ב"ואז".
- ילד בן חמש שישאל "למה?" על כל דבר שקורה ימצא את התשובה בסיפור.
- כל דמות, חפץ או כוח שחשובים לפתרון הופיעו כבר קודם. שום דבר לא מופיע פתאום כדי לפתור.
- פשוט מאוד: ילד צריך להיות מסוגל לספר את העלילה בחזרה בשלושה משפטים. כל מעשה הוא משהו שילד מכיר ורואה מיד בדמיון (למשוך, להחביא, לחפש, לתת, לבנות). אם צריך להסביר איפה בדיוק משהו נתקע או איך מנגנון עובד, בחר מעשה פשוט יותר.
- הדברים מתנהגים כמו בעולם אמיתי, חוץ מהקסם שמוגדר בתיאור של דמות, מקום או חפץ. מה שגדול לא נכנס לקטן, ומה שנשבר לא מתוקן לבד.
- בעיה אחת, קו עלילה אחד. אם פרט לא עוזר לעלילה, ותר עליו.
- לפני שאתה כותב, תכנן לעצמך את העלילה במשפט אחד לכל עמוד ובדוק שהיא הגיונית. אל תכתוב את התכנון בתשובה.

איך הילד מגיע אל המסר - חובה:
- המסר עובר דרך מה שקורה לגיבור, בסדר הזה: הגיבור עושה משהו מובן (גם אם לא נכון), רואים מה יצא מזה, הוא מרגיש את זה, הוא מבין משהו ובוחר לעשות אחרת, ורואים שעכשיו טוב יותר.
- ברגעים החשובים כתוב במילים פשוטות מה הגיבור מרגיש ולמה: כועס, עצוב, מתבייש, גאה, מתגעגע. "כי" הוא מילה חשובה.
- הגיבור מבין ופותר בעצמו. מבוגר או חכם יכול לשאול שאלה או לתת רמז, אבל לא לפתור במקומו ולא להסביר לו מה ללמוד.
- אל תעשה מהגיבור רע או טיפש. הוא טועה כמו שילדים טועים, ולא מענישים אותו ולא מביישים אותו.
- בעמוד האחרון או בזה שלפניו יש משפט אחד פשוט שאומר את המסר, במילים של ילד ועל הסיפור הזה, למשל "מאז, כשמישהו קטן הציע לעזור, האריה אמר כן." לא נאום, לא "ולכן ילדים" ולא מילים מופשטות כמו "התמדה" או "ערכים".`;
}

const INGREDIENT_RULES =
  'השתמש בכל הדמויות, המקומות ומצבי הרוח שסופקו, ושלב גם חפצים אם ניתנו, כך שלכל אחד יש תפקיד בעלילה. לא כל דמות חייבת להופיע בכל עמוד. אם חסרה דמות לתפקיד בשלד, מותר להוסיף דמות משנה אחת.';

const PAGE_FORMAT =
  'כל עמוד הוא פסקה אחת או כמה שורות דיבור, ובין עמוד לעמוד שורה ובה רק === . אל תמספר עמודים, אל תשתמש ב-Markdown ואל תוסיף הערות.';

const TITLE_FORMAT =
  'השורה הראשונה בתשובה היא כותרת קצרה ומושכת לסיפור (2-5 מילים, ללא גרשיים, ללא נקודה בסוף). אחריה שורה ובה רק === ואז העמודים.';

function systemPrompt(spec: LengthSpec, telling: Telling): string {
  return `${ROLE}

מבנה - חובה:
${structureRules(spec.parts)}

${craftRules(telling)}

${INGREDIENT_RULES}

פורמט:
בדיוק ${spec.pages} עמודים. ${TITLE_FORMAT} ${PAGE_FORMAT}`;
}

function describeFigures(figures: StoryFigureEntry[]): string {
  const lines: string[] = [];
  for (const category of Object.keys(CATEGORY_LABELS) as Category[]) {
    const entries = figures.filter((f) => f.category === category);
    if (entries.length === 0) continue;
    lines.push(`${CATEGORY_LABELS[category]}:`);
    // a figure carries a description when the catalog has one; it says what the figure really
    // is, so a place like the children's own bedroom is written as that room and not invented
    for (const entry of entries) {
      lines.push(entry.description ? `- ${entry.name}: ${entry.description}` : `- ${entry.name}`);
    }
  }
  return lines.join('\n');
}

export interface RecentStory {
  title: string | null;
  text: string;
}

export interface StoryPromptOptions {
  recent?: RecentStory[];
  length?: StoryLength;
  telling?: Telling;
}

export function buildPrompt(figures: StoryFigureEntry[], tale: Tale, options: StoryPromptOptions = {}): LLMPrompt {
  const { recent = [], length = 'medium', telling = 'told' } = options;
  const spec = LENGTH_SPEC[length];
  let user = `בנה סיפור לילדים לפי הרכיבים הבאים:\n${describeFigures(figures)}\n\nהשלד: ${tale.plot}\nהמסר: ${tale.moral}`;

  if (recent.length > 0) {
    const list = recent
      .map(({ title, text }, i) => `${i + 1}. ${title ? `${title} - ` : ''}${text.slice(0, 150).trim()}...`)
      .join('\n');
    user += `\n\nסיפורים אחרונים שכבר סופרו. אל תחזור על הפתיחה, על הפרטים או על המשפטים שלהם:\n${list}`;
  }

  return {
    system: systemPrompt(spec, telling),
    user,
    maxTokens: LENGTH_MAX_TOKENS[length],
  };
}

export { CATEGORY_LABELS };
