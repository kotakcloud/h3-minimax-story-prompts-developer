// Hindi (and other Indian scripts) written in English letters the way people type Hinglish: "मैं हूं कालू भूत!" ->
// "Main hoon Kalu Bhoot!". Transliteration, not translation: the same words, plain ASCII, no diacritics. Local and
// rule-based (no AI call, safe for the browser). Latin text, digits and punctuation stay as they are.
//
// How it reads a word: letters -> sounds, then the silent "a" is dropped (word end, and between two sounds in the
// middle as in कमला -> kamla, समझना -> samajhna), then long vowels are written the Hinglish way: doubled only in a
// one-syllable word that ends in a consonant or nasal (bhoot, hoon, baat, jeet), single elsewhere (Kalu, pani, bhagwan);
// a word that starts with आ keeps "aa" (aap, aaj, aashram). Gujarati, Bengali, Punjabi and the southern scripts are read
// through the matching Devanagari letters (same Unicode layout), so they come out readable but less polished.

type Sound =
  | { kind: "C"; latin: string; letter: string; visarga?: boolean }
  | { kind: "V"; vowel: string; inherent: boolean; independent: boolean; nasal: "" | "anusvara" | "chandrabindu" };

const CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n", "ऩ": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ऱ": "r", "ल": "l", "ळ": "l", "ऴ": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h",
};
// With a nukta (dot below): Urdu and Persian sounds. ड़ / ढ़ stay d / dh, as Hinglish writes them (ladki, bada, badhai).
const WITH_NUKTA: Record<string, string> = { "क": "q", "ख": "kh", "ग": "gh", "ज": "z", "झ": "zh", "फ": "f", "ड": "d", "ढ": "dh", "य": "y" };
// Letters that come with the nukta built in; NFC text keeps them split, but typed text may not.
const PRECOMPOSED: Record<string, string> = {
  "क़": "क़", "ख़": "ख़", "ग़": "ग़", "ज़": "ज़",
  "ड़": "ड़", "ढ़": "ढ़", "फ़": "फ़", "य़": "य़", "ऩ": "ऩ", "ऱ": "ऱ", "ऴ": "ऴ",
};
const VOWEL_SIGNS: Record<string, string> = {
  "ा": "aa", "ि": "i", "ी": "ii", "ु": "u", "ू": "uu", "ृ": "ri", "ॄ": "ri", "ॢ": "li",
  "ॅ": "e", "ॆ": "e", "े": "e", "ै": "ai", "ॉ": "o", "ॊ": "o", "ो": "o", "ौ": "au",
};
const VOWELS: Record<string, string> = {
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ii", "उ": "u", "ऊ": "uu", "ऋ": "ri", "ॠ": "ri", "ऌ": "li",
  "ऍ": "e", "ऎ": "e", "ए": "e", "ऐ": "ai", "ऑ": "o", "ऒ": "o", "ओ": "o", "औ": "au",
};
const VIRAMA = "्";
const NUKTA = "़";
// A word that ends in one of these after another consonant keeps its last "a": mitra, satya, divya, Krishna, karma.
const KEEP_FINAL_A = new Set(["र", "य", "व", "ण", "न", "म"]);
const LABIAL = new Set(["प", "फ", "ब", "भ", "म"]);

// Common words the rules would spell in a less familiar way.
const WORDS: Record<string, string> = {
  "नहीं": "nahi", "नहिं": "nahi", "माँ": "maa", "मां": "maa", "यह": "yeh", "वह": "woh", "वहाँ": "wahan", "वहां": "wahan",
  "कहाँ": "kahan", "कहां": "kahan", "यहाँ": "yahan", "यहां": "yahan", "जहाँ": "jahan", "जहां": "jahan",
  "क्यों": "kyon", "क्यूँ": "kyun", "क्यूं": "kyun", "हूँ": "hoon", "हूं": "hoon",
  "कई": "kai", "वहीं": "wahin", "वही": "wahi", "यहीं": "yahin", "कहीं": "kahin",
};

// Other Indian scripts sit in 128-letter blocks laid out like Devanagari: read each letter as its Devanagari twin.
const OTHER_BLOCKS = [0x0980, 0x0a00, 0x0a80, 0x0b00, 0x0b80, 0x0c00, 0x0c80, 0x0d00];

function toDevanagari(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const base = OTHER_BLOCKS.find((start) => code >= start && code < start + 0x80);
    if (base === undefined) {
      out += PRECOMPOSED[char] ?? char;
      continue;
    }
    const offset = code - base;
    if (base === 0x0a00 && offset === 0x70) out += "ं"; // Gurmukhi tippi: a nasal
    else if (base === 0x0a00 && offset === 0x71) out += "ੱ"; // Gurmukhi addak: doubles the next letter (handled below)
    else if (base === 0x0980 && offset === 0x4e) out += "त्"; // Bengali khanda ta
    else if (offset < 0x70) out += PRECOMPOSED[String.fromCodePoint(0x0900 + offset)] ?? String.fromCodePoint(0x0900 + offset);
    else out += char;
  }
  return out;
}

/** True when the text has letters from an Indian script (Devanagari, Gujarati, Bengali, Gurmukhi, Tamil, ...). */
export function hasIndicScript(text: string): boolean {
  return /[ऀ-ൿ]/.test(text);
}

function readSounds(word: string): Sound[] {
  const sounds: Sound[] = [];
  const chars = [...word];
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    if (char === "ੱ") {
      // Addak: the next consonant is said twice.
      const next = CONSONANTS[chars[index + 1]];
      if (next) sounds.push({ kind: "C", latin: next, letter: chars[index + 1] });
      continue;
    }
    if (CONSONANTS[char]) {
      let latin = CONSONANTS[char];
      if (chars[index + 1] === NUKTA) {
        latin = WITH_NUKTA[char] ?? latin;
        index++;
      }
      // ज्ञ is said "gy" (gyan).
      if (char === "ज" && chars[index + 1] === VIRAMA && chars[index + 2] === "ञ") {
        sounds.push({ kind: "C", latin: "g", letter: "ग" });
        latin = "y";
        index += 2;
      }
      sounds.push({ kind: "C", latin, letter: chars[index] === "ञ" ? "य" : char });
      const next = chars[index + 1];
      if (VOWEL_SIGNS[next]) {
        sounds.push({ kind: "V", vowel: VOWEL_SIGNS[next], inherent: false, independent: false, nasal: "" });
        index++;
      } else if (next === VIRAMA) {
        index++;
      } else {
        sounds.push({ kind: "V", vowel: "a", inherent: true, independent: false, nasal: "" });
      }
      continue;
    }
    if (VOWELS[char]) {
      sounds.push({ kind: "V", vowel: VOWELS[char], inherent: false, independent: true, nasal: "" });
      continue;
    }
    if (char === "ं" || char === "ँ") {
      const last = sounds[sounds.length - 1];
      if (last?.kind === "V") last.nasal = char === "ं" ? "anusvara" : "chandrabindu";
      else sounds.push({ kind: "C", latin: "n", letter: "न" });
      continue;
    }
    if (char === "ः") sounds.push({ kind: "C", latin: "h", letter: "ह", visarga: true });
    // Anything else in the block (avagraha, stray signs, joiners) has no sound of its own.
  }
  return sounds;
}

const isVowel = (sound: Sound | undefined): sound is Extract<Sound, { kind: "V" }> => sound?.kind === "V";
const isConsonant = (sound: Sound | undefined): sound is Extract<Sound, { kind: "C" }> => sound?.kind === "C";

// Drops the silent inherent "a": at the end of a word, and in the middle between vowel+consonant and consonant+vowel
// (looked at from the right, so समझना -> samajhna, not samjhana).
function dropSilentA(sounds: Sound[]): Sound[] {
  const list = [...sounds];
  if (list.filter(isVowel).length < 2) return list;
  const last = list[list.length - 1];
  if (isVowel(last) && last.inherent && !last.nasal) {
    const consonant = list[list.length - 2];
    const cluster = isConsonant(consonant) && isConsonant(list[list.length - 3]);
    if (!(cluster && isConsonant(consonant) && KEEP_FINAL_A.has(consonant.letter))) list.pop();
  }
  for (let index = list.length - 1; index >= 2; index--) {
    const sound = list[index];
    if (!isVowel(sound) || !sound.inherent || sound.nasal) continue;
    const before = list[index - 2];
    if (isVowel(before) && !before.nasal && isConsonant(list[index - 1]) && isConsonant(list[index + 1]) && isVowel(list[index + 2])) {
      list.splice(index, 1);
    }
  }
  return list;
}

function writeWord(word: string): string {
  if (WORDS[word]) return WORDS[word];
  const sounds = dropSilentA(readSounds(word));
  const syllables = sounds.filter(isVowel).length;
  let out = "";
  sounds.forEach((sound, index) => {
    const previous = sounds[index - 1];
    const next = sounds[index + 1];
    if (isConsonant(sound)) {
      let latin = sound.latin;
      // व: "w" after a consonant (bhagwan, swarg, vishwas) and before aa / o (wala, diwali, wo); "v" elsewhere.
      if (sound.letter === "व" && (isConsonant(previous) || (isVowel(next) && (next.vowel === "aa" || next.vowel === "o")))) latin = "w";
      // फ with no vowel after it is "f" even when typed without the nukta: sirf, saaf, taraf.
      if (sound.letter === "फ" && !isVowel(next)) latin = "f";
      out += latin;
      return;
    }
    const last = index === sounds.length - 1;
    const closed = Boolean(sound.nasal) || (isConsonant(next) && !isVowel(sounds[index + 2]));
    let vowel = sound.vowel;
    switch (sound.vowel) {
      case "a":
        // A short "a" before a silent ह reads "e": pehle, kehna, rehta.
        if (isConsonant(next) && next.letter === "ह" && !next.visarga && isConsonant(sounds[index + 2])) vowel = "e";
        break;
      case "aa":
        vowel = (sound.independent && index === 0) || (syllables === 1 && closed) ? "aa" : "a";
        break;
      case "ii":
        if (sound.nasal) vowel = "i";
        else if (sound.independent && isVowel(previous) && previous.inherent) vowel = "yi"; // gayi, nayi
        else vowel = syllables === 1 && closed ? "ee" : "i";
        break;
      case "uu":
        vowel = syllables === 1 && closed ? "oo" : "u";
        break;
      case "e":
        if (sound.independent && isVowel(previous) && ["a", "aa", "i", "ii"].includes(previous.vowel)) vowel = "ye"; // gaye, chahiye
        if (sound.nasal && last) vowel = `${vowel.slice(0, -1)}ei`; // mein, karein
        break;
    }
    out += vowel;
    if (sound.nasal) {
      // Word-final ं after a short "a" is the Sanskrit "m" (swayam, evam); before p/b/m an anusvara is "m" too.
      const nextLetter = isConsonant(next) ? next.letter : "";
      out += (last && sound.vowel === "a" && sound.nasal === "anusvara") || (sound.nasal === "anusvara" && LABIAL.has(nextLetter)) ? "m" : "n";
    }
  });
  return out;
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * The text in English letters (romanised Hinglish). Line breaks, spacing, punctuation, digits and Latin text are kept;
 * ।/॥ become full stops. Sentence starts are capitalised, and so are words that match one of the `names` (character
 * names, in any script), e.g. "कालू भूत" with names ["Kalu Bhoot"] -> "Kalu Bhoot".
 */
export function romanize(text: string, names: string[] = []): string {
  const source = toDevanagari(text.normalize("NFC"));
  const proper = new Map<string, string>();
  for (const name of names) {
    for (const part of romanizePlain(toDevanagari(name.normalize("NFC"))).split(/[^A-Za-z]+/)) {
      if (part.length > 1) proper.set(part.toLowerCase(), capital(part.toLowerCase()));
    }
  }
  const words = source.replace(/[ऀ-ॣॱ-ॿੱ‌‍]+/g, (word, offset: number) => {
    const latin = writeWord(word.replace(/[‌‍]/g, ""));
    const before = source.slice(0, offset).replace(/[\s"'“‘(\[«-]+$/, "");
    const startsSentence = !before || /[.!?।॥\n]$/.test(before) || /\n\s*$/.test(source.slice(0, offset));
    return proper.get(latin) ?? (startsSentence ? capital(latin) : latin);
  });
  return words
    .replace(/[।॥]+/g, ".")
    .replace(/॰/g, ".")
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));
}

// Without capitals or names (used to read the names themselves).
function romanizePlain(text: string): string {
  return text.replace(/[ऀ-ॣॱ-ॿੱ]+/g, (word) => writeWord(word));
}
