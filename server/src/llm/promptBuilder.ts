import { Category, LLMPrompt, StoryFigureEntry, StoryLength } from '../types';

const CATEGORY_LABELS: Record<Category, string> = {
  character: 'דמויות',
  location: 'מקומות',
  mood: 'מצבי רוח',
  object: 'חפצים',
};

interface LengthSpec {
  pages: number;
  refrain: string;
}

// A story is a picture book: a fixed number of pages, each one a small scene of a few short
// sentences. Counting pages is something the models do reliably, unlike counting words.
const LENGTH_SPEC: Record<StoryLength, LengthSpec> = {
  short: { pages: 6, refrain: '3' },
  medium: { pages: 9, refrain: '3-4' },
  long: { pages: 13, refrain: '4-5' },
};

const PAGE_WORDS = { range: '25-40', min: 20, max: 45 };

// Hebrew costs roughly 4-6 tokens a word across these models. The length is steered by the
// prompt; this only stops a story being truncated.
const LENGTH_MAX_TOKENS: Record<StoryLength, number> = {
  short: 2500,
  medium: 5000,
  long: 8000,
};

// The craft rules every story follows - distilled from how published Hebrew picture
// books are written: few words, lots of action and speech, a line that repeats, no moral.
function craftRules(spec: LengthSpec): string {
  return `דמויות ודיבור:
- לכל דמות תכונה אחת שמשפיעה על מה שקורה. לכל היותר שלוש דמויות מדברות.
- לפחות שליש מהמשפטים הם דיבור ישיר, בשורות קצרות של עד 8 מילים. אחרי דיבור כתוב "אמר", "אמרה", "שאל", "צעק" או "לחשה" - או בלי תגית בכלל. לא "השיב", לא "הפטיר", לא "קרא בהתרגשות".
- בהזכרה הראשונה אמור מה הדמות (למשל "טלי האוגרת", "הדרקון ניצוץ"). אחרי זה קרא לה בשם קצר, ואל תחזור על התיאור שלה. דמות שכבר יש לה שם מוכר נשארת בשם הזה.
- קבע לכל דמות מין דקדוקי אחד (זכר או נקבה), והשתמש בו בעקביות מוחלטת בכל פועל, שם תואר וכינוי, כולל בדיאלוג שהדמות אומרת על עצמה.
- מצב הרוח שסופק הוא הרגש שהסיפור עובר דרכו: הראה אותו במעשים ובדיבור, ואל תכתוב את שמו.

שורה חוזרת - חובה:
- שורה קצרה אחת (2-6 מילים) שחוזרת ${spec.refrain} פעמים בסיפור השלם, תמיד בנקודה דומה (למשל אחרי כל ניסיון), עם שינוי קטן בפעם האחרונה. היא יכולה להיות משהו שהגיבור אומר, צליל, או שאלה. בלי חרוזים מאולצים.

עמודים - חובה:
- כל עמוד הוא סצנה קטנה אחת: ${PAGE_WORDS.range} מילים, לא פחות מ-${PAGE_WORDS.min} ולא יותר מ-${PAGE_WORDS.max}.
- בכל עמוד קורה משהו שאפשר לצייר. כל עמוד שונה מקודמו במקום, בפעולה או במי שנמצא בו.
- סוף עמוד גורם לרצות לדפדף: משהו עומד לקרות, מישהו שואל, נשמע רעש.

שפה:
- עברית ישראלית מדוברת, חמה ותקינה. כל המילים הן מילים שילד בן חמש שומע כל יום, חוץ ממילה מיוחדת אחת או שתיים בכל הסיפור (פועל מדויק, צליל מצחיק).
- רוב המשפטים 4-9 מילים. אף משפט לא ארוך מ-14 מילים. רעיון אחד במשפט. ערבב: קצר, קצר, ואז קצת יותר ארוך.
- לכל היותר תואר אחד ליד שם עצם, ואף פעם לא שני תארים יחד ("קטן ומתוק", "רך וחמים"). דימוי ("כמו...") לכל היותר אחד בכל הסיפור.
- אל תתאר את מה שהציור כבר מראה: צבעים, בגדים, איך נראים החדר, השמיים או האור.
- זמן עבר לאורך כל הסיפור, חוץ מבדיבור.
- לא "אשר" אלא "ש-"; לא "כאשר" אלא "כש-"; לא "לפתע" ולא "הנה" (מחק, או "פתאום" פעם אחת לכל היותר); לא "אולם" או "אך" אלא "אבל"; לא "על מנת" אלא "כדי"; לא "ביתו", "אמה", "חברו" אלא "הבית שלו", "אמא שלה", "החבר שלו"; לא "הביט" או "התבונן" אלא "הסתכל"; לא "נטל" אלא "לקח"; לא "פסע" אלא "הלך"; לא "השיב" אלא "ענה"; לא "בסופו של דבר" אלא "בסוף"; לא "עליו ל-" אלא "הוא צריך ל-".
- בלי סביל ("נלקח", "הובא"), בלי "לא רק... אלא גם", ובלי ביטויים מתורגמים מאנגלית ("זה עשה אותו שמח").
- מותרות מילות צליל (בום, פוף, שששש, טראח) וקריאות ("וואו", "אוף"), במידה.
- דוגמה לכיוון בלבד - אל תשתמש בשמות או בתוכן שלה:
  לא כך: "בבוקר שטוף שמש זהובה, בחדר קטן ומלא צעצועים צבעוניים, ישבה הארנבת הקטנה והמתוקה וחשה תחושה עמוקה של עצב."
  אלא כך: "דובי רצה את הכדור. אבל הכדור היה למעלה, על הארון. "אני אקפוץ!" אמר דובי. הופ! לא הגיע."

בטוח וחיובי, בלי פחד אמיתי, בלי סכנה ובלי אלימות. מותר קושי, אכזבה, מבוכה ושטויות מצחיקות - הם מה שהופך סיפור למעניין.`;
}

const ROLE =
  'אתה כותב ספרי ילדים מאוירים לבני 3-8, שהורה מקריא בקול לפני השינה. בספר טוב לגיל הזה יש מעט מילים והרבה קורה: רוב המשפטים הם פעולה או דיבור, לא תיאור.';

const OPENING_RULES = `- כבר במשפט הראשון או השני יש את הגיבור ואת מה שהוא רוצה או צריך עכשיו. אל תפתח בתיאור של מקום, מזג אוויר או שעה ביום. אל תפתח ב"יום אחד", "פעם אחת", "לפני זמן רב" או "היה היה".
- משהו עומד בדרך. הגיבור מנסה ונכשל, וכל ניסיון שונה מהקודם. כל ניסיון שנכשל הוא סצנה עם פעולה ודיבור, לא משפט אחד בדרך.`;

const ENDING_RULES = `- הפתרון מגיע ממשהו שהדמויות עושות, מבינות או מוותרות עליו בעצמן. חפץ קסום עוזר רק בזכות בחירה נכונה של הדמויות, ולא פותר את הסיפור לבדו.
- העמוד האחרון רגוע ומכין לשינה: המשפטים קצרים עוד יותר והפעלים שקטים, והשורה החוזרת מופיעה בפעם האחרונה בגרסה רכה. סיים בתמונה שקטה אחת. ההרפתקה לא מתבררת כחלום.
- בלי מוסר השכל ובלי סיכום, גם לא בדיאלוג. אסור לכתוב "וכך הם למדו ש...", "מאז ידעו ש...", "יחד הכל אפשרי", "הצלחנו בזכות התמדה!". הדמויות מדברות על מה שקורה עכשיו, לא על מה שלמדו.`;

const INGREDIENT_RULES =
  'השתמש בכל הדמויות, המקומות ומצבי הרוח שסופקו, ושלב גם חפצים אם ניתנו. לא כל דמות חייבת להופיע בכל עמוד.';

const PAGE_FORMAT =
  'כל עמוד הוא פסקה אחת או כמה שורות דיבור, ובין עמוד לעמוד שורה ובה רק === . אל תמספר עמודים, אל תשתמש ב-Markdown ואל תוסיף הערות.';

const TITLE_FORMAT =
  'השורה הראשונה בתשובה היא כותרת קצרה ומושכת לסיפור (2-5 מילים, ללא גרשיים, ללא נקודה בסוף). אחריה שורה ובה רק === ואז העמודים.';

function systemPrompt(spec: LengthSpec): string {
  return `${ROLE}

מבנה - חובה:
${OPENING_RULES}
${ENDING_RULES}

${craftRules(spec)}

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
}

export function buildPrompt(figures: StoryFigureEntry[], options: StoryPromptOptions = {}): LLMPrompt {
  const { recent = [], length = 'medium' } = options;
  const spec = LENGTH_SPEC[length];
  let user = `בנה סיפור לילדים לפי הרכיבים הבאים:\n${describeFigures(figures)}`;

  if (recent.length > 0) {
    const list = recent
      .map(({ title, text }, i) => `${i + 1}. ${title ? `${title} - ` : ''}${text.slice(0, 150).trim()}...`)
      .join('\n');
    // showing only the openings taught it to vary the first line while keeping the same plot,
    // so spell out that the shape of the story is what has to differ
    user +=
      `\n\nסיפורים אחרונים שכבר סופרו. אל תחזור על סוג הבעיה, על מבנה העלילה, על הפתיחה או על השורה החוזרת שלהם:\n${list}` +
      '\n\nאם בסיפורים האלה היה מסע אל מקום, הפעם הכל קורה במקום אחד. אם משהו אבד בהם, הפעם שום דבר לא אובד. בחר סוג בעיה אחר - למשל משהו שלא מצליחים לעשות, משהו שלא נכנס או לא מגיע, משהו שמתקלקל, מישהו שמתבייש, או שני חברים שרוצים דברים שונים.';
  }

  return {
    system: systemPrompt(spec),
    user,
    maxTokens: LENGTH_MAX_TOKENS[length],
  };
}

export { CATEGORY_LABELS };
