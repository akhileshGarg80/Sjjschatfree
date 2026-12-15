export interface LanguageOption {
  code: string;
  googleCode: string;
  speechCode: string;
  myMemoryCode?: string;
  name: string;
  nativeName: string;
  hint?: string;
  romanize?: boolean;
  rtl?: boolean;
  aliases?: string[];
}

// English, Simple English (Roman/Hinglish) + all 22 Scheduled Languages of India (Eighth Schedule of the Constitution)
export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', googleCode: 'en', speechCode: 'en-IN', myMemoryCode: 'en-IN', name: 'English', nativeName: 'English', hint: 'Standard', aliases: ['eng', 'angrezi'] },
  { code: 'en-simple', googleCode: 'en', speechCode: 'hi-IN', myMemoryCode: 'en-IN', name: 'Simple English', nativeName: 'Simple English', hint: 'Roman · Hinglish', romanize: true, aliases: ['hinglish', 'roman', 'simple'] },
  { code: 'hi', googleCode: 'hi', speechCode: 'hi-IN', myMemoryCode: 'hi-IN', name: 'Hindi', nativeName: 'हिन्दी', aliases: ['hin', 'hinglish'] },
  { code: 'bn', googleCode: 'bn', speechCode: 'bn-IN', myMemoryCode: 'bn-IN', name: 'Bengali', nativeName: 'বাংলা', aliases: ['bangla', 'benglish'] },
  { code: 'te', googleCode: 'te', speechCode: 'te-IN', myMemoryCode: 'te-IN', name: 'Telugu', nativeName: 'తెలుగు', aliases: ['tel'] },
  { code: 'mr', googleCode: 'mr', speechCode: 'mr-IN', myMemoryCode: 'mr-IN', name: 'Marathi', nativeName: 'मराठी', aliases: ['mar'] },
  { code: 'ta', googleCode: 'ta', speechCode: 'ta-IN', myMemoryCode: 'ta-IN', name: 'Tamil', nativeName: 'தமிழ்', aliases: ['tam', 'tanglish'] },
  { code: 'ur', googleCode: 'ur', speechCode: 'ur-IN', myMemoryCode: 'ur-PK', name: 'Urdu', nativeName: 'اردو', rtl: true, aliases: ['urd'] },
  { code: 'gu', googleCode: 'gu', speechCode: 'gu-IN', myMemoryCode: 'gu-IN', name: 'Gujarati', nativeName: 'ગુજરાતી', aliases: ['guj'] },
  { code: 'kn', googleCode: 'kn', speechCode: 'kn-IN', myMemoryCode: 'kn-IN', name: 'Kannada', nativeName: 'ಕನ್ನಡ', aliases: ['kan'] },
  { code: 'or', googleCode: 'or', speechCode: 'or-IN', myMemoryCode: 'or-IN', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', aliases: ['oriya', 'odia'] },
  { code: 'ml', googleCode: 'ml', speechCode: 'ml-IN', myMemoryCode: 'ml-IN', name: 'Malayalam', nativeName: 'മലയാളം', aliases: ['mal', 'manglish'] },
  { code: 'pa', googleCode: 'pa', speechCode: 'pa-Guru-IN', myMemoryCode: 'pa-IN', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', aliases: ['panjabi', 'punj'] },
  { code: 'as', googleCode: 'as', speechCode: 'as-IN', myMemoryCode: 'as-IN', name: 'Assamese', nativeName: 'অসমীয়া', aliases: ['axomiya'] },
  { code: 'mai', googleCode: 'mai', speechCode: 'hi-IN', name: 'Maithili', nativeName: 'मैथिली', aliases: ['maithli'] },
  { code: 'sat', googleCode: 'sat', speechCode: 'hi-IN', name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', aliases: ['santhali', 'ol chiki'] },
  { code: 'ks', googleCode: 'ks', speechCode: 'ur-IN', name: 'Kashmiri', nativeName: 'کٲشُر', rtl: true, aliases: ['koshur'] },
  { code: 'ne', googleCode: 'ne', speechCode: 'ne-NP', myMemoryCode: 'ne-NP', name: 'Nepali', nativeName: 'नेपाली', aliases: ['nep'] },
  { code: 'sd', googleCode: 'sd', speechCode: 'sd-IN', myMemoryCode: 'sd-PK', name: 'Sindhi', nativeName: 'سنڌي', rtl: true, aliases: ['sindh'] },
  { code: 'doi', googleCode: 'doi', speechCode: 'hi-IN', name: 'Dogri', nativeName: 'डोगरी', aliases: ['dogra'] },
  { code: 'gom', googleCode: 'gom', speechCode: 'kok-IN', name: 'Konkani', nativeName: 'कोंकणी', aliases: ['goan konkani', 'kok'] },
  { code: 'mni-Mtei', googleCode: 'mni-Mtei', speechCode: 'en-IN', name: 'Manipuri', nativeName: 'ꯃꯩꯇꯩꯂꯣꯟ', aliases: ['meitei', 'meiteilon', 'mni'] },
  { code: 'brx', googleCode: 'brx', speechCode: 'hi-IN', name: 'Bodo', nativeName: "बर'", aliases: ['bodo', 'boro'] },
  { code: 'sa', googleCode: 'sa', speechCode: 'sa-IN', myMemoryCode: 'sa-IN', name: 'Sanskrit', nativeName: 'संस्कृतम्', aliases: ['samskritam', 'san'] },
];

const BY_CODE = new Map<string, LanguageOption>(
  SUPPORTED_LANGUAGES.map((lang) => [lang.code.toLowerCase(), lang])
);

export function getLanguageByCode(code?: string | null): LanguageOption | undefined {
  if (!code) return undefined;
  return BY_CODE.get(code.toLowerCase());
}

export function isRtlLanguage(code?: string | null): boolean {
  return Boolean(getLanguageByCode(code)?.rtl);
}

export function filterLanguages(query: string): LanguageOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return SUPPORTED_LANGUAGES;
  return SUPPORTED_LANGUAGES.filter((lang) => {
    if (lang.name.toLowerCase().includes(q)) return true;
    if (lang.nativeName.toLowerCase().includes(q)) return true;
    if (lang.code.toLowerCase().includes(q)) return true;
    return Boolean(lang.aliases?.some((a) => a.includes(q)));
  });
}
