/**
 * The languages the app supports as learning languages. Each has an in-app
 * keyboard, a locale for keyboard/spell-check hints and a voice locale.
 *
 * Learners choose from this list when adding a language (free-form names are
 * no longer offered, so every language has a working keyboard). Languages
 * added earlier under any name keep working: `findSupportedLanguage` matches
 * them by alias.
 */

export type Script = 'hebrew' | 'arabic' | 'greek' | 'cyrillic' | 'latin';

export type SupportedLanguage = {
  /** Display name, also the stored language-folder name for new folders. */
  name: string;
  /** How the language calls itself, shown next to the name. */
  nativeName: string;
  /** BCP-47 tag for keyboard and spell-check hints. */
  locale: string;
  /** Voice locale for text-to-speech. */
  speechLocale: string;
  script: Script;
  keyboard: string;
  aliases: RegExp;
};

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { name: 'Greek', nativeName: 'Ελληνικά', locale: 'el', speechLocale: 'el-GR', script: 'greek', keyboard: 'greek', aliases: /greek|ελληνικ/i },
  { name: 'Levantine Arabic', nativeName: 'عربي شامي', locale: 'ar', speechLocale: 'ar-LB', script: 'arabic', keyboard: 'arabic', aliases: /arabic|عربي/i },
  { name: 'Spanish', nativeName: 'Español', locale: 'es', speechLocale: 'es-ES', script: 'latin', keyboard: 'spanish', aliases: /spanish|español|espanol/i },
  { name: 'French', nativeName: 'Français', locale: 'fr', speechLocale: 'fr-FR', script: 'latin', keyboard: 'french', aliases: /french|français|francais/i },
  { name: 'Italian', nativeName: 'Italiano', locale: 'it', speechLocale: 'it-IT', script: 'latin', keyboard: 'italian', aliases: /italian|italiano/i },
  { name: 'German', nativeName: 'Deutsch', locale: 'de', speechLocale: 'de-DE', script: 'latin', keyboard: 'german', aliases: /german|deutsch/i },
  { name: 'Portuguese', nativeName: 'Português', locale: 'pt', speechLocale: 'pt-PT', script: 'latin', keyboard: 'portuguese', aliases: /portuguese|português|portugues/i },
  { name: 'Turkish', nativeName: 'Türkçe', locale: 'tr', speechLocale: 'tr-TR', script: 'latin', keyboard: 'turkish', aliases: /turkish|türkçe|turkce/i },
  { name: 'Russian', nativeName: 'Русский', locale: 'ru', speechLocale: 'ru-RU', script: 'cyrillic', keyboard: 'russian', aliases: /russian|русск/i },
  { name: 'English', nativeName: 'English', locale: 'en', speechLocale: 'en-US', script: 'latin', keyboard: 'english', aliases: /english/i },
  { name: 'Hebrew', nativeName: 'עברית', locale: 'he', speechLocale: 'he-IL', script: 'hebrew', keyboard: 'hebrew', aliases: /hebrew|עברית/i },
];

export function findSupportedLanguage(name: string): SupportedLanguage | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  return SUPPORTED_LANGUAGES.find((language) => language.aliases.test(trimmed)) ?? null;
}
