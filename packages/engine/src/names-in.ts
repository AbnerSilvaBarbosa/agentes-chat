/**
 * Who a message names, by @ or by name, the way the router reads it (ADR 0074) and the triage of a message sent while
 * an agent works (ADR 0112 addendum of 2026-12-13): a whole first name or handle, any
 * case and accent. A name that is also an everyday word ("Uma", "Will", "Max") counts only where it reads as a name.
 */

/** Someone a message can name: a person by first name or handle, an agent by handle or first name. */
export interface Nameable {
  id: string;
  /** A person's name, or an agent's `@handle`. */
  label: string;
  agent: boolean;
  keys: string[];
}

/** Lower case, no accents: how names are compared with a message's words. */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** A name's first word, folded ("Ana Clara" → "ana"). */
export const firstWord = (text: string) => fold(text).match(/[\p{L}\p{N}]+/u)?.[0] ?? "";

/**
 * Everyday words that are also names, folded: articles, pronouns and short words of the languages people here write
 * in most (Portuguese, Spanish, English), plus a few nouns and verbs that are common first names. Written as a plain
 * word ("mano, faz uma coisa") one of these names nobody: an agent called Uma would otherwise be spoken to by every
 * other sentence.
 */
const EVERYDAY_WORDS: ReadonlySet<string> = new Set(
  // Portuguese
  (
    "um uma uns umas os as ao aos de da do das dos em no na nos nas num numa por pra pro para com sem que se me te " +
    "lhe mas mais bem sim nao ja so la ali aqui isso isto esse essa este esta ele ela eles elas eu tu voce vc meu " +
    "minha seu sua ate ou mes dia ano hoje vai vou faz tem ter ser ver dar boa bom era foi sol mar luz paz flor lua " +
    "rosa vida joia fe ai " +
    // Spanish
    "un uno unos el los las lo del al en con sin pero muy ya si yo mi su " +
    // English
    "an the and or to of in on at for is it be as by we us my he she his her so yes will may can max mark bill art " +
    "hope joy sky rose grace"
  ).split(" "),
);

/** Words that open a greeting, folded: "oi uma!" speaks to Uma. */
const GREETINGS: ReadonlySet<string> = new Set(
  "oi ola opa ei eai ai fala alo salve valeu obrigado obrigada dia tarde noite hey hi hello yo thanks hola buenas gracias".split(
    " ",
  ),
);

interface Word {
  /** Folded. */
  word: string;
  /** Read as a name here, for an everyday word (`EVERYDAY_WORDS`); any other word is a name wherever it is. */
  asName: boolean;
}

/** A message mostly in capitals says nothing by its capitals ("FAZ UMA COISA"). */
function shoutingIn(body: string) {
  const letters = body.match(/\p{L}/gu) ?? [];
  return letters.length >= 4 && letters.filter((l) => l !== l.toLowerCase()).length / letters.length > 0.6;
}

/** `body`'s words, each split both ways a name is written ("ana", "ana-clara", "dev_ops"). */
function wordsOf(body: string): Word[] {
  const shouting = shoutingIn(body);
  const words: Word[] = [];
  for (const pattern of [/[\p{L}\p{N}]+/gu, /[\p{L}\p{N}_-]+/gu]) {
    const all = [...body.matchAll(pattern)];
    all.forEach((m, i) => {
      const word = fold(m[0]);
      words.push({ word, asName: !EVERYDAY_WORDS.has(word) || readsAsName(body, m, all[i - 1], shouting) });
    });
  }
  return words;
}

/**
 * Whether an everyday word reads as a name where it stands: written with @; capitalized inside a sentence ("fala com a
 * Uma"); or called out, followed by a comma, "!", "?" or the end, at the start of a sentence, after a greeting or
 * after a comma ("uma, faz isso", "oi uma!", "valeu, uma").
 */
function readsAsName(body: string, m: RegExpExecArray, previous: RegExpExecArray | undefined, shouting: boolean) {
  const at = m.index;
  const before = body.slice(0, at);
  if (before.endsWith("@")) return true;
  const sentenceStart = /(^|[.!?\n:])[\s"'“(]*$/u.test(before);
  const word = m[0];
  if (!shouting && !sentenceStart && word[0] !== word[0]?.toLowerCase()) return true;
  const calledOut = /^\s*([,!?]|$)/u.test(body.slice(at + word.length));
  if (!calledOut) return false;
  return sentenceStart || /,\s*$/u.test(before) || (previous !== undefined && GREETINGS.has(fold(previous[0])));
}

/** Whether `key` (a first name or handle) is named among `words`. */
const named = (words: Word[], key: string) => {
  const k = fold(key);
  return k.length > 1 && words.some((w) => w.word === k && w.asName);
};

/**
 * Who `body` names besides `authorId`, by @ or by name: a whole first name or handle, any case and accent
 * ("boa noite BRÚNA" names Bruna), an everyday word only where it reads as a name ("mano, faz uma coisa" names no Uma).
 */
export function namesIn(body: string, nameable: Nameable[], authorId: string | null): Nameable[] {
  const words = wordsOf(body);
  return nameable.filter((n) => n.id !== authorId && n.keys.some((k) => named(words, k)));
}

/**
 * The id of who each word of `body` names (split as `[\p{L}\p{N}_-]+`), or undefined: for reading names in a row.
 * An everyday word names someone only where it reads as a name, as in `namesIn`.
 */
export function namedAt(body: string, nameable: Nameable[]): { word: string; id: string | undefined }[] {
  const all = [...body.matchAll(/[\p{L}\p{N}_-]+/gu)];
  const shouting = shoutingIn(body);
  return all.map((m, i) => {
    const word = fold(m[0]);
    const asName = !EVERYDAY_WORDS.has(word) || readsAsName(body, m, all[i - 1], shouting);
    const id = asName ? nameable.find((n) => n.keys.some((k) => k.length > 1 && fold(k) === word))?.id : undefined;
    return { word, id };
  });
}
