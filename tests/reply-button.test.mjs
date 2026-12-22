import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { sourceLoader } from './load-source.mjs';

/** What the reply button puts on the screen, drawn with plain elements in place of the phone's. */
function draw(state) {
    const { THEME } = sourceLoader()('src/theme/theme.ts');
    const theme = THEME('dark');
    const plain = name => ({ children, style, accessibilityLabel }) => React.createElement(name, { 'aria-label': accessibilityLabel, 'data-style': style && JSON.stringify(Object.assign({}, ...[style].flat().filter(Boolean))) }, children);
    const load = sourceLoader({
        react: { __esModule: true, default: React, ...React },
        'react-native': { ActivityIndicator: () => React.createElement('i', null, '(busy)'), Pressable: plain('button'), Text: plain('span'), View: plain('div'), StyleSheet: { create: value => value } },
        '@expo/vector-icons': { Ionicons: ({ name }) => React.createElement('i', null, `(${name})`) },
        '../theme/ThemeContext': { useAppTheme: () => ({ theme }) },
    });
    const { ReplyButton } = load('src/components/ReplyButton.tsx');
    const { RESTING } = load('src/services/replyControl.ts');
    const html = renderToStaticMarkup(React.createElement(ReplyButton, { state: { ...RESTING, ...state }, language: 'Chinese', blocked: '', onHold: () => undefined }));
    return { text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), filled: html.includes(`backgroundColor&quot;:&quot;${theme.colors.accent}&quot;`) };
}

test('the button says the microphone is open, and is filled, only while it is', () => {
    const open = draw({ held: true, tapped: true });
    assert.match(open.text, /^\(mic\) Microphone open, speak now Each time you pause, it is said in Chinese\. Tap to turn the microphone off\./);
    assert.equal(open.filled, true);
    const waiting = draw({ held: true, tapped: true, deaf: true });
    assert.match(waiting.text, /^\(volume-high\) Saying it in Chinese, then you can go on/);
    assert.equal(waiting.filled, false, 'open, but it does not hear the wearer now');
    assert.deepEqual(draw({ held: true }), { text: '(mic) Release to say it in Chinese', filled: true });
    assert.deepEqual(draw({ working: true }), { text: '(busy) Getting your words…', filled: false });
    assert.deepEqual(draw({ saying: true }), { text: '(volume-high) Saying it in Chinese…', filled: false });
    assert.deepEqual(draw({}), { text: '(mic-outline) Hold to reply in Chinese', filled: false });
});

test('a note from the microphone replaces the hint', () => {
    assert.match(draw({ held: true, tapped: true, note: 'Listening through your headphones.' }).text, /speak now Listening through your headphones\.$/);
});
