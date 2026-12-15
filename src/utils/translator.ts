import { getLanguageByCode } from './languages';

export interface TranslationResult {
  text: string;
  detectedLang?: string;
  wasTranslated: boolean;
  failed?: boolean;
}

const MAX_CACHE = 400;
const cache = new Map<string, TranslationResult>();

function setCached(key: string, value: TranslationResult) {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

// Strictly romanized Hindi words (never valid common English words).
const STRONG_HINGLISH_WORDS = new Set([
  'kya', 'kyu', 'kyun', 'kyunki', 'kaise', 'kaisa', 'kaisi', 'kahan', 'kaha', 'kahaan',
  'nahi', 'nahin', 'nhi', 'haan', 'hanji', 'hain', 'hoon', 'aap', 'aapka', 'aapki',
  'aapke', 'tum', 'tumhara', 'tumhari', 'tumhe', 'mera', 'meri', 'tera', 'teri',
  'tere', 'humara', 'hamara', 'humari', 'hamari', 'bhai', 'bhaiya', 'yaar', 'dost',
  'theek', 'thik', 'accha', 'achha', 'acha', 'bahut', 'bohot', 'bhot', 'bahot',
  'karo', 'karna', 'karne', 'karta', 'karti', 'karte', 'krna', 'kro', 'rha', 'rhi', 'rhe',
  'raha', 'rahi', 'rahe', 'gaya', 'gayi', 'gaye', 'chahiye', 'chaahiye', 'chahie',
  'bolo', 'bolna', 'batao', 'bata', 'batana', 'suno', 'dekho', 'dekhna', 'chalo', 'chalna',
  'milte', 'milna', 'milenge', 'aaj', 'abhi', 'phir', 'lekin', 'magar', 'kuch', 'kuchh',
  'sabse', 'samajh', 'samjha', 'samjhe', 'samjhi', 'baat', 'kaam', 'ghar', 'paani', 'pani',
  'khana', 'khaana', 'paisa', 'paise', 'waqt', 'shukriya', 'dhanyawad', 'dhanyavaad',
  'namaste', 'namaskar', 'pranam', 'jaldi', 'ruko', 'aao', 'aana', 'jao', 'jaana', 'jaunga',
  'aaunga', 'wala', 'wali', 'wale', 'kitna', 'kitne', 'kitni', 'pehle', 'pahle',
  'baad', 'saath', 'sath', 'bahar', 'andar', 'upar', 'neeche', 'idhar', 'udhar',
  'kidhar', 'mujhe', 'mjhe', 'mujhko', 'tujhe', 'tujhko', 'usko', 'unhe', 'unka', 'unki',
  'uska', 'uski', 'uske', 'iska', 'iski', 'iske', 'yahan', 'yaha', 'wahan', 'waha',
  'mausam', 'bhasha', 'zindagi', 'zaroor', 'jarur', 'zaruri', 'bilkul', 'sirf',
  'thoda', 'thodi', 'thode', 'zyada', 'jyada', 'zyaada', 'kaafi', 'kafi', 'sahi', 'galat',
  'pata', 'lagta', 'lagti', 'lagte', 'hua', 'hui', 'hoga', 'hogi', 'honge',
  'hota', 'hoti', 'hote', 'tha', 'thi', 'raho', 'rehta', 'rehti', 'subah', 'shaam',
  'raat', 'dopahar', 'kal', 'parso', 'khabar', 'haal', 'chutti', 'dhyan', 'khush', 'dukhi',
  'gussa', 'pyaar', 'pyar', 'padhai', 'bhej', 'bhejo', 'bhejna', 'bheja', 'liya', 'diya',
  'dega', 'degi', 'dena', 'lena', 'aaya', 'aayi', 'aaye', 'nikal', 'pahunch', 'pohoch',
  'khud', 'apna', 'apni', 'apne', 'sabko', 'sabhi', 'kisi', 'kisiko', 'kaun', 'kon',
  'gya', 'gyi', 'gye', 'jata', 'jati', 'jate', 'aata', 'aati', 'aate', 'rahta', 'rahti',
  'rahte', 'hun', 'krta', 'krti', 'krte', 'bolta', 'bolti', 'padega', 'padegi', 'bhejta',
  'bhejti', 'milta', 'milti', 'samjh', 'horha', 'horhi', 'kuchh', 'chhiye', 'chhaiye',
]);

const MILD_HINGLISH_WORDS = new Set([
  'hai', 'ho', 'hu', 'tu', 'mein', 'mai', 'mere', 'aur', 'bhi', 'toh', 'koi', 'sab',
  'woh', 'yeh', 'ye', 'wo', 'kar', 'kr', 'mat', 'hum', 'fir', 'han', 'na', 'ji',
  'ko', 'ke', 'ki', 'ka', 'pe', 'h', 'agar',
]);

const COMMON_ENGLISH_WORDS = new Set([
  'the', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should',
  'can', 'could', 'may', 'might', 'must', 'an', 'this', 'that', 'these', 'those',
  'with', 'from', 'into', 'about', 'after', 'before', 'between', 'under', 'over',
  'through', 'during', 'without', 'against', 'for', 'of', 'to', 'in', 'on', 'at', 'by',
  'and', 'or', 'not', 'but', 'because', 'while', 'if', 'else', 'than', 'then',
  'what', 'where', 'when', 'why', 'which', 'who', 'how', 'there', 'their', 'they',
  'them', 'we', 'us', 'you', 'your', 'our', 'his', 'her', 'its', 'she', 'he',
  'very', 'much', 'many', 'more', 'most', 'some', 'any', 'every', 'each', 'all', 'both',
  'ever', 'never', 'always', 'often', 'just', 'only', 'also', 'even', 'still', 'already',
  'here', 'now', 'today', 'tomorrow', 'yesterday', 'please', 'thank', 'thanks', 'sorry',
  'hello', 'good', 'great', 'nice', 'world', 'time', 'people', 'going', 'coming',
  'doing', 'making', 'getting', 'looking', 'want', 'need', 'know', 'think', 'like', 'love',
]);

function isMostlyLatin(text: string): boolean {
  const letters = text.match(/\p{L}/gu);
  if (!letters || letters.length === 0) return false;
  const latin = letters.filter((ch) => /[a-zA-Z]/.test(ch)).length;
  return latin / letters.length > 0.85;
}

function hasNonLatinLetters(text: string): boolean {
  const letters = text.match(/\p{L}/gu);
  if (!letters || letters.length === 0) return false;
  return letters.some((ch) => !/[a-zA-Z\u00C0-\u024F]/.test(ch));
}

function polishRomanizedText(text: string): string {
  return text
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/(^|[.!?]\s+|\n)([a-z])/g, (_, prefix: string, ch: string) => prefix + ch.toUpperCase())
    .trim();
}

function isNonTranslatable(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  // Pure URL
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  // No alphabetic characters at all (only numbers, punctuation, emojis)
  return !/\p{L}/u.test(trimmed);
}

function looksLikeHinglish(text: string): boolean {
  if (!isMostlyLatin(text)) return false;
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z\s']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;

  let strong = 0;
  let mild = 0;
  let english = 0;
  for (const token of tokens) {
    if (STRONG_HINGLISH_WORDS.has(token)) strong++;
    else if (MILD_HINGLISH_WORDS.has(token)) mild++;
    if (COMMON_ENGLISH_WORDS.has(token)) english++;
  }

  // Never phonetically transliterate genuine English sentences.
  if (english >= 2 && strong < 2) return false;
  if (english >= strong + mild) return false;

  if (tokens.length <= 4) {
    return (strong >= 1 && english === 0) || (mild >= 2 && english === 0);
  }
  return strong >= 2 || (strong >= 1 && mild >= 2 && english <= 1);
}

function normalizeCompare(s: string): string {
  return s.toLowerCase().replace(/[\s.,!?;:'"’“”\-–—]+/g, ' ').trim();
}

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function googleTransliterateToHindi(text: string): Promise<string | null> {
  // Split into safe chunks preserving line breaks so punctuation and newlines survive cleanly.
  const lines = text.split('\n');
  const outLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      outLines.push('');
      continue;
    }
    const url = `https://inputtools.google.com/request?text=${encodeURIComponent(
      trimmed
    )}&itc=hi-t-i0-und&num=1&cp=0&cs=1&ie=utf-8&oe=utf-8`;
    const res = await fetchWithTimeout(url, 6000);
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data) || data[0] !== 'SUCCESS' || !Array.isArray(data[1])) {
      return null;
    }
    const rebuilt = (data[1] as unknown[])
      .map((segment) => {
        if (!Array.isArray(segment)) return '';
        const candidates = segment[1];
        if (Array.isArray(candidates) && typeof candidates[0] === 'string') {
          return candidates[0];
        }
        return typeof segment[0] === 'string' ? segment[0] : '';
      })
      .join(' ')
      .replace(/\s+([.,!?;:])/g, '$1')
      .trim();
    outLines.push(rebuilt || trimmed);
  }

  return outLines.join('\n');
}

async function googleTranslate(
  text: string,
  sourceLang: string,
  targetLang: string
): Promise<{ text: string; detectedLang?: string } | null> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
    sourceLang
  )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(url, 8000);
  if (!res.ok) return null;
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;

  const translated = (data[0] as unknown[])
    .map((chunk) => (Array.isArray(chunk) && typeof chunk[0] === 'string' ? chunk[0] : ''))
    .join('');
  if (!translated) return null;

  const detectedLang = typeof data[2] === 'string' ? data[2] : undefined;
  return { text: translated, detectedLang };
}

async function googleRomanize(
  text: string
): Promise<{ text: string; detectedLang?: string } | null> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&dt=rm&q=${encodeURIComponent(
    text
  )}`;
  const res = await fetchWithTimeout(url, 8000);
  if (!res.ok) return null;
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;

  const romanParts: string[] = [];
  for (const chunk of data[0] as unknown[]) {
    if (Array.isArray(chunk) && typeof chunk[3] === 'string' && chunk[3].trim()) {
      romanParts.push(chunk[3]);
    }
  }
  const combined = romanParts.join('').trim();
  if (!combined) return null;

  const detectedLang = typeof data[2] === 'string' ? data[2] : undefined;
  return { text: polishRomanizedText(combined), detectedLang };
}

async function myMemoryTranslate(
  text: string,
  sourceLang: string,
  targetLang: string
): Promise<string | null> {
  const pair = `${sourceLang}|${targetLang}`;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text
  )}&langpair=${encodeURIComponent(pair)}`;
  const res = await fetchWithTimeout(url, 8000);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    responseStatus?: number;
    responseData?: { translatedText?: string };
  };
  if (data.responseStatus !== 200) return null;
  const translated = data.responseData?.translatedText?.trim();
  return translated || null;
}

export async function translateText(
  rawText: string,
  targetLangCode: string
): Promise<TranslationResult> {
  const trimmed = rawText.trim();
  if (isNonTranslatable(trimmed)) {
    return { text: rawText, wasTranslated: false };
  }

  const target = getLanguageByCode(targetLangCode);
  if (!target) {
    return { text: rawText, wasTranslated: false };
  }

  const cacheKey = `${target.code}::${trimmed}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  // Simple English (romanize): convert non-Latin scripts phonetically into Roman/English letters
  // (e.g. "राम भोपाल जाता है।" -> "Ram bhopal jata hai.") while keeping Latin/Hinglish as-is.
  if (target.romanize) {
    if (!hasNonLatinLetters(trimmed)) {
      return { text: rawText, wasTranslated: false };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { text: rawText, wasTranslated: false, failed: true };
    }
    try {
      const roman = await googleRomanize(trimmed);
      if (roman) {
        const result: TranslationResult = {
          text: roman.text,
          detectedLang: roman.detectedLang,
          wasTranslated: normalizeCompare(roman.text) !== normalizeCompare(trimmed),
        };
        setCached(cacheKey, result);
        return result;
      }
    } catch {
      // Fall through to failed state without semantic translation
    }
    return { text: rawText, wasTranslated: false, failed: true };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { text: rawText, wasTranslated: false, failed: true };
  }

  const hinglish = looksLikeHinglish(trimmed);

  try {
    // 1. If the message looks like everyday romanized Hindi (Hinglish), first convert it into
    // clean Devanagari so conversational idioms translate reliably into English or any Indian language.
    if (hinglish) {
      const devanagari = await googleTransliterateToHindi(trimmed).catch(() => null);
      if (devanagari && normalizeCompare(devanagari) !== normalizeCompare(trimmed)) {
        if (target.googleCode === 'hi') {
          const result: TranslationResult = {
            text: devanagari,
            detectedLang: 'hi',
            wasTranslated: true,
          };
          setCached(cacheKey, result);
          return result;
        }
        const fromHindi = await googleTranslate(devanagari, 'hi', target.googleCode).catch(
          () => null
        );
        if (fromHindi) {
          const result: TranslationResult = {
            text: fromHindi.text,
            detectedLang: 'hi',
            wasTranslated: normalizeCompare(fromHindi.text) !== normalizeCompare(trimmed),
          };
          setCached(cacheKey, result);
          return result;
        }
      }
    }

    // 2. Primary free translation engine (supports English + all 22 Scheduled Languages of India).
    const primary = await googleTranslate(trimmed, 'auto', target.googleCode);
    if (primary) {
      const result: TranslationResult = {
        text: primary.text,
        detectedLang: primary.detectedLang,
        wasTranslated: normalizeCompare(primary.text) !== normalizeCompare(trimmed),
      };
      setCached(cacheKey, result);
      return result;
    }
  } catch {
    // Fall through to backup engine
  }

  // 3. Backup free translation engine when supported by MyMemory.
  if (target.myMemoryCode) {
    try {
      const sourceGuess = hinglish
        ? 'hi-IN'
        : isMostlyLatin(trimmed)
          ? 'en-IN'
          : 'autodetect';
      if (sourceGuess !== target.myMemoryCode) {
        const backup = await myMemoryTranslate(trimmed, sourceGuess, target.myMemoryCode);
        if (backup) {
          const result: TranslationResult = {
            text: backup,
            detectedLang: hinglish ? 'hi' : undefined,
            wasTranslated: normalizeCompare(backup) !== normalizeCompare(trimmed),
          };
          setCached(cacheKey, result);
          return result;
        }
      }
    } catch {
      // Ignore fallback errors
    }
  }

  return { text: rawText, wasTranslated: false, failed: true };
}
