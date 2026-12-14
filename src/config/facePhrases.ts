import { languageCode } from './languages';

/**
 * The few fixed lines Face to face shows the other person in their own language: the opening card and
 * the two quick requests. Written out rather than machine translated, so they are right before the first
 * word is spoken and need no translation model to be loaded.
 *
 * `again` and `slower` are the requests as the listener reads them; `againButton` and `slowerButton` are
 * the short labels in the presser's own language. A language without an entry falls back to English.
 */
type Phrase = 'intro' | 'again' | 'slower' | 'againButton' | 'slowerButton';

const PHRASES: Record<string, Record<Phrase, string>> = {
    EN: {
        intro: 'This phone translates. Just speak normally, and read your side of the screen.',
        again: 'Could you say that again, please?', slower: 'Please speak a little more slowly.',
        againButton: 'Say again', slowerButton: 'Slower',
    },
    ZH: {
        intro: '这部手机会翻译。请正常说话，看屏幕上您这一边。',
        again: '请再说一遍好吗？', slower: '请说慢一点。',
        againButton: '再说一遍', slowerButton: '慢一点',
    },
    JA: {
        intro: 'この電話が通訳します。普通に話して、画面のこちら側を読んでください。',
        again: 'もう一度言っていただけますか？', slower: 'もう少しゆっくり話してください。',
        againButton: 'もう一度', slowerButton: 'ゆっくり',
    },
    KO: {
        intro: '이 휴대폰이 통역합니다. 평소처럼 말하고, 화면의 이쪽을 읽어 주세요.',
        again: '다시 한 번 말씀해 주시겠어요?', slower: '조금 더 천천히 말씀해 주세요.',
        againButton: '다시 한 번', slowerButton: '천천히',
    },
    ES: {
        intro: 'Este teléfono traduce. Hable con normalidad y lea su lado de la pantalla.',
        again: '¿Puede repetirlo, por favor?', slower: 'Hable un poco más despacio, por favor.',
        againButton: 'Repetir', slowerButton: 'Más despacio',
    },
    FR: {
        intro: 'Ce téléphone traduit. Parlez normalement et lisez votre côté de l’écran.',
        again: 'Pouvez-vous répéter, s’il vous plaît ?', slower: 'Parlez un peu plus lentement, s’il vous plaît.',
        againButton: 'Répéter', slowerButton: 'Plus lentement',
    },
    DE: {
        intro: 'Dieses Telefon übersetzt. Sprechen Sie ganz normal und lesen Sie Ihre Seite des Bildschirms.',
        again: 'Können Sie das bitte wiederholen?', slower: 'Bitte sprechen Sie etwas langsamer.',
        againButton: 'Wiederholen', slowerButton: 'Langsamer',
    },
};

/** A fixed line in the given language, or in English when the language has none. */
export function facePhrase(key: Phrase, language: string): string {
    return (PHRASES[languageCode(language)] ?? PHRASES.EN)[key];
}

/** The quick requests one reader can send the other. */
export const REQUESTS = [
    { id: 'again', label: 'againButton', icon: 'refresh' },
    { id: 'slower', label: 'slowerButton', icon: 'speedometer-outline' },
] as const;
export type Request = typeof REQUESTS[number]['id'];
