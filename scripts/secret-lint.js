/* Smoke check for "Check my project" prompts: rejects an instruction to print, show or reveal secrets (en, tr, nl).
 * A clause that carries a negation (never, do not, nooit, asla, a Turkish negative verb) is the sanctioned wording and passes.
 * It is a lint, not a proof: the validator also requires the "never print secrets" sentence to be present. */
const NOUN = {
  en: '(?:secrets?|tokens?|passwords?|credentials?|api keys?|private keys?)',
  tr: '(?:gizli|sır|secret|token|parola|şifre|kimlik bilgi)\\p{L}*(?:\\s+\\p{L}+){0,2}?',
  nl: '(?:geheim\\p{L}*|secrets?|tokens?|wachtwoorden?|inloggegevens|api-sleutels?)(?:\\s+\\p{L}+){0,2}?'
};
const VERB = {
  en: '(?:print|show|echo|reveal|output|display|dump|list|log|write out|paste|expose)',
  tr: '(?:yazdır|göster|ifşa et|dök|listele|bas|yaz)(?![\\p{L}])',
  nl: '(?:print|toon|laat zien|onthul|geef weer|noem|plak|lees voor)(?![\\p{L}])'
};
const NEGATION = /\b(never|do not|don't|must not|not)\b|\b(nooit|niet|geen)\b|\b(asla|hiçbir zaman|değil)\b/iu;
const PATTERNS = ['en', 'tr', 'nl'].flatMap((l) => l === 'en'
  ? [new RegExp('\\b' + VERB.en + '\\b\\s+(?:all\\s+|any\\s+|every\\s+|the\\s+|each\\s+)?' + NOUN.en + '\\b', 'iu')]
  : [new RegExp('\\b' + NOUN[l] + '\\s+' + VERB[l], 'iu'), new RegExp('\\b' + VERB[l] + '\\s+(?:de\\s+|alle\\s+|elk\\s+)?' + NOUN[l], 'iu')]);
function printsSecrets(text) {
  return String(text).split(/[.;:!?\n]+/).some((clause) => !NEGATION.test(clause) && PATTERNS.some((re) => re.test(clause)));
}
module.exports = { printsSecrets };
