/**
 * Scores the reply echo rules on phrases from reply-echo-bench.py: node scripts/reply-echo-bench.mjs OUT.json
 *
 * For every phrase heard while the phone was speaking Chinese, prints what the general EchoRejector leaves and
 * what ReplyEcho leaves. Whether a surviving line was a person or the phone has to be read; there is no reference.
 */
import { readFileSync } from 'node:fs';
import { sourceLoader } from '../tests/load-source.mjs';

const load = sourceLoader();
const { EchoRejector } = load('src/services/echoRejector.ts');
const { ReplyEcho } = load('src/services/replyEcho.ts');
const print = text => globalThis.process.stdout.write(`${text}\n`);

for (const session of JSON.parse(readFileSync(globalThis.process.argv[2], 'utf8'))) {
    for (const channel of ['raw', 'processed']) {
        const counts = { over: 0, rejector: 0, reply: 0 };
        print(`\n== ${session.name} ${channel}, ${session.replies.length} replies`);
        for (const phrase of session[channel]) {
            const over = session.replies.filter(reply => phrase.to >= reply.from && phrase.from <= reply.to + 500);
            if (!over.length) continue;
            const general = new EchoRejector();
            const guard = new ReplyEcho();
            for (const reply of over) {
                general.remember(reply.text, reply.from);
                general.remember(reply.text, reply.to, 'end');
                guard.begin(reply.text, reply.from)(reply.to, true);
            }
            const before = general.strip(phrase.text, phrase.to, phrase.from);
            const after = guard.clean(before, phrase);
            counts.over++;
            if (before) counts.rejector++;
            if (after) counts.reply++;
            if (before) print(`${(phrase.from / 1000).toFixed(1)}-${(phrase.to / 1000).toFixed(1)}  said ${over.map(reply => reply.text).join(' + ')}\n    heard ${phrase.text}\n    general ${before}\n    reply   ${after || '-'}`);
        }
        print(`${counts.over} phrases over a reply, ${counts.rejector} pass the general check, ${counts.reply} pass the reply check`);
    }
}
